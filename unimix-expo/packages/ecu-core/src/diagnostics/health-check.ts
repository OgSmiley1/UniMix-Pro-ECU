import { Diagnosis, Finding, ScanReport, TelemetrySample } from '@unimix/shared-types';
import type { OBD2Adapter } from '../adapters/obd2/OBD2Adapter';
import { HealthScore, healthScore } from '../performance/performance';
import { analyzeScan } from './analyze';

/**
 * One-tap health check: the full scan, then an idle test averaged over many readings, then a
 * plain verdict and a fix plan saying who can fix each issue (the app over OBD, you, or a
 * mechanic). Averaging matters: a single snapshot can catch a momentary trim swing and
 * look like a fault.
 */

export interface IdleStats {
  samples: number;
  seconds: number;
  rpmMean?: number;
  /** Standard deviation of idle rpm: how steady the idle is. */
  rpmStd?: number;
  afrMean?: number;
  afrStd?: number;
  voltageMean?: number;
  coolantMean?: number;
}

export type FixWho = 'app' | 'you' | 'mechanic';

export interface FixStep {
  who: FixWho;
  text: string;
}

export interface FixItem {
  title: string;
  severity: Finding['severity'];
  steps: FixStep[];
  /** The one OBD action that applies after the repair (both use Mode 04). */
  appAction?: 'clear-codes' | 'reset-learning';
}

export interface HealthCheckResult {
  report: ScanReport;
  idle?: IdleStats;
  score: HealthScore;
  verdict: 'running-well' | 'needs-attention' | 'needs-fixing';
  verdictText: string;
  fixes: FixItem[];
}

const mean = (a: number[]): number => a.reduce((x, y) => x + y, 0) / a.length;
const std = (a: number[]): number => {
  const m = mean(a);
  return Math.sqrt(mean(a.map((v) => (v - m) ** 2)));
};
const col = (samples: TelemetrySample[], k: keyof TelemetrySample): number[] =>
  samples.map((s) => s[k]).filter((v): v is number => typeof v === 'number');

/** Average every numeric reading over the idle test. */
export function averageSamples(samples: TelemetrySample[]): TelemetrySample {
  const out: Record<string, number> = { timestamp: samples[samples.length - 1]?.timestamp ?? Date.now() };
  const keys = new Set(samples.flatMap((s) => Object.keys(s)));
  for (const k of keys) {
    if (k === 'timestamp' || k === 'cycleMs') continue;
    const v = col(samples, k as keyof TelemetrySample);
    if (v.length) out[k] = Math.round(mean(v) * 100) / 100;
  }
  return out as unknown as TelemetrySample;
}

export function idleStats(samples: TelemetrySample[], seconds: number): IdleStats {
  const rpm = col(samples, 'rpm');
  const afr = col(samples, 'afr');
  const v = col(samples, 'batteryV');
  const c = col(samples, 'coolantC');
  return {
    samples: samples.length,
    seconds,
    rpmMean: rpm.length ? mean(rpm) : undefined,
    rpmStd: rpm.length > 3 ? std(rpm) : undefined,
    afrMean: afr.length ? mean(afr) : undefined,
    afrStd: afr.length > 3 ? std(afr) : undefined,
    voltageMean: v.length ? mean(v) : undefined,
    coolantMean: c.length ? mean(c) : undefined,
  };
}

/** Findings only an idle test over time can show. */
export function idleFindings(st: IdleStats): Finding[] {
  const out: Finding[] = [];
  const ev = [`${st.samples} readings over ${st.seconds} s`];
  if (st.rpmStd !== undefined && st.rpmMean !== undefined) {
    ev.push(`idle ${Math.round(st.rpmMean)} rpm ± ${Math.round(st.rpmStd)}`);
    if (st.rpmStd > 60) {
      out.push({
        severity: 'soon',
        title: 'Rough or hunting idle',
        detail: `Idle speed is swinging by about ±${Math.round(st.rpmStd)} rpm. A healthy engine holds within about ±25 rpm. You may feel shaking at traffic lights.`,
        evidence: ev,
        causes: ['A weak ignition coil or worn spark plug (coils are a known weak point on this engine family)', 'Dirty throttle body', 'Vacuum leak', 'Dirty MAF sensor'],
        actions: ['Clean the throttle body and MAF sensor.', 'Check the coils and plugs (swap coils between cylinders to see if a fault moves).', 'Listen for vacuum leaks around the intake.'],
      });
    } else if (st.rpmStd > 30) {
      out.push({
        severity: 'info',
        title: 'Idle slightly unsteady',
        detail: `Idle varies by about ±${Math.round(st.rpmStd)} rpm. Often normal with the AC or fans cycling; worth watching.`,
        evidence: ev,
        actions: ['Repeat the check with AC off once the engine is fully warm.'],
      });
    } else {
      out.push({ severity: 'ok', title: 'Idle is smooth', detail: `Idle holds steady at about ${Math.round(st.rpmMean)} rpm (±${Math.round(st.rpmStd)}).`, evidence: ev, actions: [] });
    }
  }
  if (st.afrMean !== undefined && (st.coolantMean ?? 90) > 70) {
    const e = [`average air/fuel ${st.afrMean.toFixed(2)}${st.afrStd !== undefined ? ` ± ${st.afrStd.toFixed(2)}` : ''}`];
    if (st.afrMean > 15.3 || st.afrMean < 14.1) {
      out.push({
        severity: 'soon',
        title: `Idle mixture ${st.afrMean > 15.3 ? 'lean' : 'rich'}`,
        detail: 'A warm engine at idle should average very close to 14.7:1. This one stays off target, so the engine computer is not able to fully correct it.',
        evidence: e,
        causes: st.afrMean > 15.3 ? ['Vacuum leak', 'Dirty MAF', 'Low fuel pressure'] : ['Leaking injector', 'High fuel pressure', 'Faulty sensor'],
        actions: ['Check the fuel trims on both banks in the scan below.', 'Clean the MAF sensor; check intake hoses.'],
      });
    } else {
      out.push({ severity: 'ok', title: 'Idle mixture on target', detail: 'The air/fuel ratio averages close to 14.7:1, so the fuel control is working.', evidence: e, actions: [] });
    }
  }
  return out;
}

/** Translate findings into who-does-what steps, ending with the one OBD action when it helps. */
export function buildFixPlan(d: Diagnosis, hasCodes: boolean): FixItem[] {
  const items: FixItem[] = [];
  for (const f of d.findings) {
    if (f.severity === 'ok') continue;
    const steps: FixStep[] = [];
    const t = f.title.toLowerCase();
    const mechanicJob = /charging|overheat|engine position|crank|cam|transmission|abs|airbag|network|catalytic/.test(`${t} ${f.detail.toLowerCase()}`);
    for (const a of f.actions.slice(0, 3)) steps.push({ who: mechanicJob ? 'mechanic' : 'you', text: a });
    let appAction: FixItem['appAction'];
    if (f.codes?.length) {
      appAction = 'clear-codes';
      steps.push({ who: 'app', text: 'After the repair: clear the codes, then drive normally and re-check. If the code returns, the cause is still there.' });
    } else if (/trim|mixture|idle|air flow|lean|rich/.test(t)) {
      appAction = 'reset-learning';
      steps.push({ who: 'app', text: 'After cleaning or repairing: reset the learned fuel and idle values so the engine computer re-adapts to the fixed engine, then drive 20-30 minutes and re-check.' });
    } else if (f.severity === 'info') {
      continue; // nothing to act on
    }
    if (steps.length) items.push({ title: f.title, severity: f.severity, steps, appAction });
  }
  if (items.length === 0 && hasCodes) {
    items.push({ title: 'Stored codes', severity: 'info', steps: [{ who: 'app', text: 'Clear the codes after checking them, then re-check after a drive.' }], appAction: 'clear-codes' });
  }
  return items;
}

export function verdictOf(d: Diagnosis, score: HealthScore): Pick<HealthCheckResult, 'verdict' | 'verdictText'> {
  if (d.status === 'urgent' || score.score < 55) {
    return { verdict: 'needs-fixing', verdictText: 'Needs fixing. Start with the first item below.' };
  }
  if (d.status === 'attention' || score.score < 90) {
    return { verdict: 'needs-attention', verdictText: 'Running, with a few things to look at.' };
  }
  return { verdict: 'running-well', verdictText: 'Running well. No faults and the engine behaves normally.' };
}

/**
 * The one-tap check. `idleSeconds` of live readings are taken after the scan; for the idle
 * test to count, the car should be parked with the engine running.
 */
export async function runHealthCheck(
  adapter: OBD2Adapter,
  opts: { scanId: string; idleSeconds?: number; vehicle?: ScanReport['vehicle']; onProgress?: (m: string, f: number) => void },
): Promise<HealthCheckResult> {
  const progress = opts.onProgress ?? (() => undefined);
  const report = await adapter.runScan({ scanId: opts.scanId, vehicle: opts.vehicle, onProgress: (m, f) => progress(m, f * 0.5) });
  const seconds = opts.idleSeconds ?? 20;
  const samples: TelemetrySample[] = [];
  let idle: IdleStats | undefined;
  const parked = (report.live.speedKph ?? 0) < 1 && (report.live.rpm ?? 0) > 400;
  if (parked) {
    const end = Date.now() + seconds * 1000;
    while (Date.now() < end) {
      try {
        samples.push(await adapter.readTelemetry());
      } catch {
        break;
      }
      progress(`Idle test: ${samples.length} readings`, 0.5 + (0.45 * (seconds * 1000 - (end - Date.now()))) / (seconds * 1000));
    }
  } else {
    report.notes.push(
      (report.live.rpm ?? 0) <= 400
        ? 'Idle test skipped: start the engine (parked) for the full check.'
        : 'Idle test skipped: the car is moving. Park with the engine running for the full check.',
    );
  }
  if (samples.length >= 5) {
    // Judge on averages over the test, not on one snapshot.
    report.live = { ...report.live, ...averageSamples(samples) };
    idle = idleStats(samples, seconds);
  }
  const diagnosis = analyzeScan(report);
  if (idle) diagnosis.findings.push(...idleFindings(idle));
  const rank = { urgent: 0, soon: 1, info: 2, ok: 3 } as const;
  diagnosis.findings.sort((a, b) => rank[a.severity] - rank[b.severity]);
  report.diagnosis = diagnosis;
  const score = healthScore(diagnosis) as HealthScore;
  const hasCodes = report.storedDtcs.length + report.pendingDtcs.length > 0;
  progress('Done', 1);
  return { report, idle, score, ...verdictOf(diagnosis, score), fixes: buildFixPlan(diagnosis, hasCodes) };
}

import { Diagnosis, TelemetrySample } from '@unimix/shared-types';

/**
 * Performance and economy maths from standard OBD-II data only (no extra hardware).
 * Everything here is an ESTIMATE: it is derived from the air-flow sensor and vehicle speed,
 * so it is good for comparing runs on the same car, not for dyno-grade numbers.
 */

/** Petrol density used for fuel-volume estimates (g per litre). */
const PETROL_G_PER_L = 745;
/**
 * Rule of thumb for naturally aspirated petrol engines: about 1.32 crank hp per g/s of air
 * (10 hp per lb/min). Typically within about ±15 % of a dyno figure.
 */
export const HP_PER_GS = 1.32;

export function estimateHp(mafGs: number | undefined): number | undefined {
  if (mafGs === undefined || mafGs <= 0) return undefined;
  return mafGs * HP_PER_GS;
}

/** Torque in Nm from (estimated) horsepower and rpm. */
export function estimateTorqueNm(hp: number | undefined, rpm: number | undefined): number | undefined {
  if (hp === undefined || rpm === undefined || rpm < 500) return undefined;
  return (hp * 0.7457 * 9549) / rpm;
}

/** Fuel flow in litres per hour: the ECU's own value when it reports one, else from air flow. */
export function fuelLph(s: TelemetrySample): number | undefined {
  if (s.fuelRateLph !== undefined) return s.fuelRateLph;
  if (s.mafGs === undefined) return undefined;
  const afr = s.afr !== undefined && s.afr > 9 && s.afr < 18 ? s.afr : 14.7;
  // During deceleration fuel cut the sensor reads very lean: no fuel is being burnt.
  if (s.afr !== undefined && s.afr >= 18) return 0;
  return ((s.mafGs / afr) * 3600) / PETROL_G_PER_L;
}

export interface EconomyState {
  distanceKm: number;
  fuelL: number;
  /** Instant consumption: L/100 km when moving, L/h when stopped. */
  instant?: { value: number; unit: 'L/100km' | 'L/h' };
  averageL100?: number;
  lastTs?: number;
}

export function newEconomy(): EconomyState {
  return { distanceKm: 0, fuelL: 0 };
}

/** Add one sample to the trip totals (trapezoid-free: uses this sample's rate over the gap). */
export function updateEconomy(state: EconomyState, s: TelemetrySample): EconomyState {
  const lph = fuelLph(s);
  const speed = s.speedKph ?? 0;
  const next: EconomyState = { ...state, lastTs: s.timestamp };
  if (state.lastTs !== undefined) {
    const dtH = Math.max(0, Math.min(5, (s.timestamp - state.lastTs) / 1000)) / 3600; // ignore gaps > 5 s
    next.distanceKm = state.distanceKm + speed * dtH;
    if (lph !== undefined) next.fuelL = state.fuelL + lph * dtH;
  }
  if (lph !== undefined) next.instant = speed > 3 ? { value: (lph / speed) * 100, unit: 'L/100km' } : { value: lph, unit: 'L/h' };
  next.averageL100 = next.distanceKm > 0.2 ? (next.fuelL / next.distanceKm) * 100 : undefined;
  return next;
}

// ---------------------------------------------------------------------------------------
// Acceleration timer
// ---------------------------------------------------------------------------------------

export type RunKind = '0-100' | '0-60mph' | '100-200' | 'quarter-mile';

export interface RunResult {
  kind: RunKind;
  seconds: number;
  /** Speed at the finish line (quarter mile), km/h. */
  trapKph?: number;
  /** ± seconds, from how often the adapter delivered samples. */
  accuracyS: number;
  peakHp?: number;
  at: number;
}

export type TimerPhase = 'waiting-stop' | 'ready' | 'running';

export interface TimerState {
  phase: TimerPhase;
  /** Time the car started moving (interpolated), ms. */
  t0?: number;
  /** Time 100 km/h was crossed on the way up, for the 100-200 run. */
  t100?: number;
  distanceM: number;
  stoppedSince?: number;
  last?: { ts: number; kph: number };
  maxKph: number;
  peakHp?: number;
  intervals: number[];
  done: Set<RunKind>;
  results: RunResult[];
}

export function newTimer(): TimerState {
  return { phase: 'waiting-stop', distanceM: 0, maxKph: 0, intervals: [], done: new Set(), results: [] };
}

const MPH60 = 96.5606;
const QUARTER_M = 402.336;

/** Time at which speed crossed `target` between two samples, by linear interpolation. */
function cross(a: { ts: number; kph: number }, b: { ts: number; kph: number }, target: number): number {
  if (b.kph === a.kph) return b.ts;
  return a.ts + ((target - a.kph) / (b.kph - a.kph)) * (b.ts - a.ts);
}

/**
 * Feed every live sample. The timer arms itself after the car has been stopped for half a
 * second, starts the moment it moves, and records 0-60 mph, 0-100 km/h, 100-200 km/h and
 * the quarter mile as each is reached. A run is abandoned if the car slows down by more
 * than 5 km/h from its best speed.
 */
export function updateTimer(prev: TimerState, s: TelemetrySample): TimerState {
  const kph = s.speedKph;
  if (kph === undefined) return prev;
  const st: TimerState = { ...prev, done: new Set(prev.done), results: [...prev.results], intervals: [...prev.intervals] };
  const cur = { ts: s.timestamp, kph };
  const last = prev.last;
  if (last) st.intervals = [...st.intervals.slice(-40), cur.ts - last.ts];
  const avgGap = st.intervals.length ? st.intervals.reduce((a, b) => a + b, 0) / st.intervals.length : 300;
  const accuracyS = Math.round((avgGap / 2 / 1000) * 100) / 100;
  const hp = estimateHp(s.mafGs);

  if (st.phase === 'waiting-stop' || st.phase === 'ready') {
    if (kph < 0.5) {
      st.stoppedSince = st.stoppedSince ?? cur.ts;
      if (cur.ts - st.stoppedSince >= 500) st.phase = 'ready';
    } else if (st.phase === 'ready' && last && last.kph < 0.5) {
      // Launch: started somewhere between the last stopped sample and this one.
      st.phase = 'running';
      st.t0 = cross(last, cur, 0.5);
      st.distanceM = 0;
      st.maxKph = kph;
      st.peakHp = hp;
      st.done = new Set();
      st.t100 = undefined;
    } else {
      st.stoppedSince = undefined;
      st.phase = 'waiting-stop';
    }
    st.last = cur;
    return st;
  }

  // running
  if (!last || st.t0 === undefined) {
    st.last = cur;
    return st;
  }
  st.distanceM += (((last.kph + kph) / 2) * (cur.ts - last.ts)) / 3600; // km/h * ms / 3600 = metres
  if (hp !== undefined) st.peakHp = Math.max(st.peakHp ?? 0, hp);
  const finish = (kind: RunKind, at: number, extra: Partial<RunResult> = {}): void => {
    if (st.done.has(kind)) return;
    st.done.add(kind);
    st.results.push({ kind, seconds: Math.round((at - (kind === '100-200' ? (st.t100 as number) : (st.t0 as number))) / 10) / 100, accuracyS, peakHp: st.peakHp ? Math.round(st.peakHp) : undefined, at: cur.ts, ...extra });
  };
  if (last.kph < MPH60 && kph >= MPH60) finish('0-60mph', cross(last, cur, MPH60));
  if (last.kph < 100 && kph >= 100) {
    const t = cross(last, cur, 100);
    finish('0-100', t);
    st.t100 = t;
  }
  if (st.t100 !== undefined && last.kph < 200 && kph >= 200) finish('100-200', cross(last, cur, 200));
  if (!st.done.has('quarter-mile') && st.distanceM >= QUARTER_M) {
    // interpolate the moment the distance passed 402.3 m
    const stepM = (((last.kph + kph) / 2) * (cur.ts - last.ts)) / 3600;
    const over = st.distanceM - QUARTER_M;
    const frac = stepM > 0 ? 1 - over / stepM : 1;
    const at = last.ts + frac * (cur.ts - last.ts);
    finish('quarter-mile', at, { trapKph: Math.round(last.kph + frac * (kph - last.kph)) });
  }
  st.maxKph = Math.max(st.maxKph, kph);
  const finishedAll = st.done.has('quarter-mile') && (st.done.has('100-200') || st.maxKph < 100);
  if (kph < st.maxKph - 5 || finishedAll) {
    st.phase = 'waiting-stop';
    st.stoppedSince = undefined;
  }
  st.last = cur;
  return st;
}

// ---------------------------------------------------------------------------------------
// Health score
// ---------------------------------------------------------------------------------------

export interface HealthScore {
  score: number;
  grade: 'Excellent' | 'Good' | 'Fair' | 'Poor' | 'Critical';
}

/** 0-100 summary of a scan: 100 = no faults; urgent findings cost the most. */
export function healthScore(d: Diagnosis | undefined): HealthScore | undefined {
  if (!d) return undefined;
  let score = 100;
  for (const f of d.findings) {
    if (f.severity === 'urgent') score -= 35;
    else if (f.severity === 'soon') score -= 12;
    else if (f.severity === 'info') score -= 3;
  }
  score = Math.max(0, Math.min(100, score));
  const grade: HealthScore['grade'] = score >= 90 ? 'Excellent' : score >= 75 ? 'Good' : score >= 55 ? 'Fair' : score >= 30 ? 'Poor' : 'Critical';
  return { score, grade };
}

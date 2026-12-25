import React, { useMemo } from 'react';
import type { ReadingSample } from '../../lib/obd/modes';
import type { Dtc } from '../../lib/obd/dtc';
import { describeDtc } from '../../lib/obd/dtc';
import { C, Card, Heading } from './ui';

interface Props {
  readings: Record<number, ReadingSample>;
  dtcs: Dtc[];
}

interface Finding {
  severity: 'info' | 'watch' | 'urgent';
  title: string;
  evidence: string;
  nextSteps: string[];
}

/**
 * Local, deterministic rule-based analyzer. It never fabricates data and
 * only triggers rules from the numbers currently read.
 */
function analyze(readings: Record<number, ReadingSample>, dtcs: Dtc[]): Finding[] {
  const val = (pid: number) => (readings[pid]?.ok ? readings[pid].value : null);
  const findings: Finding[] = [];

  const stft = val(0x06) as number | null;
  const ltft = val(0x07) as number | null;
  if (stft !== null && ltft !== null && stft + ltft > 20) {
    findings.push({
      severity: 'watch',
      title: 'Lean fuel trim across short- and long-term',
      evidence: `STFT ${stft.toFixed(1)}% + LTFT ${ltft.toFixed(1)}% = ${(stft + ltft).toFixed(1)}%`,
      nextSteps: [
        'Smoke-test intake for vacuum leaks (especially PCV and brake booster lines)',
        'Inspect MAF sensor and air filter for contamination',
        'Confirm fuel pressure at the rail against spec',
      ],
    });
  }
  if (stft !== null && ltft !== null && stft + ltft < -20) {
    findings.push({
      severity: 'watch',
      title: 'Rich fuel trim across short- and long-term',
      evidence: `STFT ${stft.toFixed(1)}% + LTFT ${ltft.toFixed(1)}% = ${(stft + ltft).toFixed(1)}%`,
      nextSteps: [
        'Check for leaking injectors or stuck-closed EVAP purge valve',
        'Confirm fuel pressure regulator holds spec',
        'Inspect upstream O2 sensor — a biased sensor can skew mixture',
      ],
    });
  }

  const ect = val(0x05) as number | null;
  if (ect !== null && ect > 105) {
    findings.push({
      severity: 'urgent',
      title: 'Coolant temperature above 105 °C',
      evidence: `ECT ${ect.toFixed(0)} °C`,
      nextSteps: [
        'Shut the engine down and let it cool before opening the cooling system',
        'Check coolant level, fan operation and radiator airflow',
        'Pressure-test the cap and inspect for head-gasket symptoms',
      ],
    });
  }

  const vbat = val(0x42) as number | null;
  if (vbat !== null && vbat < 12.2) {
    findings.push({
      severity: 'watch',
      title: 'Low control-module voltage',
      evidence: `VBAT ${vbat.toFixed(2)} V`,
      nextSteps: [
        'Verify battery terminals and ground straps',
        'Load-test the battery; a weak battery drops module voltage during cranking',
        'If engine is running, check alternator output at the B+ terminal',
      ],
    });
  }

  const misfires = dtcs.filter((d) => /^P030[0-9]$/.test(d.code));
  if (misfires.length > 0) {
    const cyl = misfires.map((d) => d.code).join(', ');
    findings.push({
      severity: 'urgent',
      title: `Misfire codes present (${misfires.length})`,
      evidence: cyl,
      nextSteps: [
        'Record freeze-frame RPM, load and ECT for the flagged cylinders',
        'Swap coils / plugs with a known-good cylinder and re-read Mode 07 pending codes',
        'Check injector resistance and compression on the flagged cylinders',
      ],
    });
  }

  const comm = dtcs.filter((d) => d.domain === 'U');
  if (comm.length > 0) {
    findings.push({
      severity: 'watch',
      title: 'Communication DTCs across the CAN network',
      evidence: comm.map((d) => d.code + (describeDtc(d.code) ? ` (${describeDtc(d.code)})` : '')).join('; '),
      nextSteps: [
        'Scan every ECU to see which modules are offline',
        'Check CAN-high / CAN-low termination (~60 Ω across the pair at the DLC)',
        'Inspect gateway module and OBD-II connector for corrosion',
      ],
    });
  }

  return findings;
}

const COLOR = { urgent: C.red, watch: C.amber, info: C.good };

export const AnalysisPanel: React.FC<Props> = ({ readings, dtcs }) => {
  const findings = useMemo(() => analyze(readings, dtcs), [readings, dtcs]);
  return (
    <section className="grid gap-3">
      <Heading title="What to check" note={findings.length ? 'Based on the live values and codes read so far.' : 'Nothing in the live values or codes points to a fault. Read all modules in Codes for the full picture.'} />
      {findings.map((f) => (
        <Card key={f.title}>
          <div className="text-[15px] font-bold" style={{ color: COLOR[f.severity] }}>{f.title}</div>
          <p className="text-[13px] mt-1 leading-snug" style={{ color: C.dim }}>{f.evidence}</p>
          <ol className="mt-2 pl-5 list-decimal grid gap-1 text-[14px] leading-snug" style={{ color: C.soft }}>
            {f.nextSteps.map((x) => <li key={x}>{x}</li>)}
          </ol>
        </Card>
      ))}
    </section>
  );
};

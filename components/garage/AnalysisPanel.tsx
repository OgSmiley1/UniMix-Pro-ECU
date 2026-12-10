import React, { useMemo, useState } from 'react';
import type { ReadingSample } from '../../lib/obd/modes';
import type { Dtc } from '../../lib/obd/dtc';
import { describeDtc } from '../../lib/obd/dtc';

interface Props {
  readings: Record<number, ReadingSample>;
  dtcs: Dtc[];
  vin: string | null;
  profile?: string | null;
}

interface Finding {
  severity: 'info' | 'watch' | 'urgent';
  title: string;
  evidence: string;
  nextSteps: string[];
}

/**
 * Local, deterministic rule-based analyzer. It never fabricates data and
 * only triggers rules from the numbers currently read. A remote AI endpoint
 * could expand these, but the user owns the call — the client ships no
 * credentials, no automatic upload.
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

  if (findings.length === 0) {
    findings.push({
      severity: 'info',
      title: 'Nothing jumping out from live data and DTCs',
      evidence: 'No rule in the local analyzer matched the current sample',
      nextSteps: [
        'Drive through the symptoms once and watch for pending DTCs (Mode 07)',
        'Capture a freeze-frame snapshot next time the complaint happens',
      ],
    });
  }
  return findings;
}

export const AnalysisPanel: React.FC<Props> = ({ readings, dtcs, vin, profile }) => {
  const [expanded, setExpanded] = useState<number | null>(0);
  const findings = useMemo(() => analyze(readings, dtcs), [readings, dtcs]);
  return (
    <section className="p-5">
      <header className="mb-4">
        <h2 className="text-xs font-black tracking-[0.3em] uppercase" style={{ color: '#D9E6EA' }}>
          Findings
        </h2>
        <p className="text-[10px] mt-1" style={{ color: '#6B8A95' }}>
          Deterministic, local rules — this screen never writes to the ECU and never leaves the device
        </p>
        <p className="text-[9px] mt-1 font-mono tracking-widest" style={{ color: '#5B7680' }}>
          VIN {vin || '—'} · PROFILE {profile || '—'}
        </p>
      </header>
      <ol className="space-y-2">
        {findings.map((f, i) => (
          <li
            key={i}
            className="rounded-2xl p-3"
            style={{
              background: '#0F1A1E',
              border: `1px solid ${
                f.severity === 'urgent' ? 'rgba(242,106,106,0.3)' : f.severity === 'watch' ? 'rgba(242,182,74,0.25)' : 'rgba(101,214,194,0.12)'
              }`,
            }}
          >
            <button
              onClick={() => setExpanded(expanded === i ? null : i)}
              className="w-full text-left flex items-start gap-3"
            >
              <span
                className="px-2 py-1 rounded-md text-[8px] font-black tracking-[0.25em]"
                style={{
                  background:
                    f.severity === 'urgent' ? '#2A1A1F' : f.severity === 'watch' ? '#2A2218' : '#122520',
                  color:
                    f.severity === 'urgent' ? '#F26A6A' : f.severity === 'watch' ? '#F2B64A' : '#65D6C2',
                }}
              >
                {f.severity.toUpperCase()}
              </span>
              <div className="flex-1">
                <div className="text-[12px] font-black tracking-wide" style={{ color: '#E7F8F4' }}>
                  {f.title}
                </div>
                <div className="text-[10px] font-mono mt-0.5" style={{ color: '#9EB7BF' }}>
                  {f.evidence}
                </div>
              </div>
            </button>
            {expanded === i && (
              <ul className="mt-2 pl-10 list-disc space-y-1 text-[11px]" style={{ color: '#D9E6EA' }}>
                {f.nextSteps.map((s, k) => (
                  <li key={k}>{s}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
};

export default AnalysisPanel;

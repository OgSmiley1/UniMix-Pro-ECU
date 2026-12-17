import React from 'react';
import InstrumentCard from './InstrumentCard';
import TachArc from './TachArc';
import type { ReadingSample } from '../../lib/obd/modes';

interface Props {
  readings: Record<number, ReadingSample>;
  traces: Record<number, number[]>;
  lastTickAt: number;
  redline: number;
  /** True when the link is not live: every value is a last-known value. */
  linkDown?: boolean;
}

const PID = {
  RPM: 0x0c,
  SPEED: 0x0d,
  COOLANT: 0x05,
  IAT: 0x0f,
  MAF: 0x10,
  TP: 0x11,
  LOAD: 0x04,
  STFT: 0x06,
  LTFT: 0x07,
  VBAT: 0x42,
  OIL: 0x5c,
  ADV: 0x0e,
  FUEL: 0x2f,
};

export const Dashboard: React.FC<Props> = ({ readings, traces, lastTickAt, redline, linkDown = false }) => {
  const fresh = (pid: number) => lastTickAt - (readings[pid]?.ts ?? 0);
  // Slow-tier values refresh every few seconds; older than 8 s means stale.
  const stale = (pid: number) => linkDown || !readings[pid] || fresh(pid) > 8000;
  const val = (pid: number) => (readings[pid]?.ok ? readings[pid].value : null);

  const coolant = val(PID.COOLANT);
  const battery = val(PID.VBAT);

  return (
    <section className="p-5 grid gap-4">
      <div
        className="rounded-3xl p-4 md:p-6"
        style={{
          background:
            'radial-gradient(1200px 400px at 50% -100px, rgba(101,214,194,0.07) 0%, transparent 60%), linear-gradient(180deg, #0F1A1E, #0A1417)',
          border: '1px solid rgba(101,214,194,0.08)',
        }}
      >
        <div className="grid md:grid-cols-[1.1fr_1fr] gap-6 items-center">
          <div style={{ opacity: linkDown ? 0.38 : 1, transition: 'opacity 200ms' }}>
          <TachArc
            rpm={val(PID.RPM) as number | null}
            speed={val(PID.SPEED) as number | null}
            battery={battery as number | null}
            coolant={coolant as number | null}
            redline={redline}
          />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <InstrumentCard
              label="Throttle"
              unit="%"
              value={val(PID.TP)}
              min={0}
              max={100}
              freshnessMs={fresh(PID.TP)}
              stale={stale(PID.TP)}
              trace={traces[PID.TP] || []}
              tone="teal"
            />
            <InstrumentCard
              label="Engine load"
              unit="%"
              value={val(PID.LOAD)}
              min={0}
              max={100}
              freshnessMs={fresh(PID.LOAD)}
              stale={stale(PID.LOAD)}
              trace={traces[PID.LOAD] || []}
              tone="teal"
            />
            <InstrumentCard
              label="MAF"
              unit="g/s"
              value={val(PID.MAF)}
              min={0}
              max={200}
              freshnessMs={fresh(PID.MAF)}
              stale={stale(PID.MAF)}
              trace={traces[PID.MAF] || []}
              tone="teal"
            />
            <InstrumentCard
              label="Intake air"
              unit="°C"
              value={val(PID.IAT)}
              min={-20}
              max={80}
              freshnessMs={fresh(PID.IAT)}
              stale={stale(PID.IAT)}
              trace={traces[PID.IAT] || []}
              tone="ink"
            />
            <InstrumentCard
              label="STFT b1"
              unit="%"
              value={val(PID.STFT)}
              min={-25}
              max={25}
              freshnessMs={fresh(PID.STFT)}
              stale={stale(PID.STFT)}
              trace={traces[PID.STFT] || []}
              tone={(val(PID.STFT) ?? 0) > 15 || (val(PID.STFT) ?? 0) < -15 ? 'amber' : 'teal'}
            />
            <InstrumentCard
              label="LTFT b1"
              unit="%"
              value={val(PID.LTFT)}
              min={-25}
              max={25}
              freshnessMs={fresh(PID.LTFT)}
              stale={stale(PID.LTFT)}
              trace={traces[PID.LTFT] || []}
              tone={(val(PID.LTFT) ?? 0) > 15 || (val(PID.LTFT) ?? 0) < -15 ? 'amber' : 'teal'}
            />
            <InstrumentCard
              label="Timing adv"
              unit="°"
              value={val(PID.ADV)}
              min={-10}
              max={50}
              freshnessMs={fresh(PID.ADV)}
              stale={stale(PID.ADV)}
              trace={traces[PID.ADV] || []}
              tone="ink"
            />
            <InstrumentCard
              label="Fuel level"
              unit="%"
              value={val(PID.FUEL)}
              min={0}
              max={100}
              freshnessMs={fresh(PID.FUEL)}
              stale={stale(PID.FUEL)}
              trace={traces[PID.FUEL] || []}
              tone="ink"
              showTrace={false}
            />
          </div>
        </div>
      </div>
    </section>
  );
};

export default Dashboard;

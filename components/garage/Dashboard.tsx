import React, { useEffect, useState } from 'react';
import type { ReadingSample } from '../../lib/obd/modes';
import { toyotaKey } from '../../lib/obd/extras';
import type { HealthFlag } from '../../lib/vehicles/health';
import { SprintTimer, TripTotals, litresPerHour } from '../../lib/vehicles/trip';
import { Btn, C, Card, Sheet } from './ui';
import { Dial } from './Dial';
import { BigGraph, Point, Spark } from './Graph';

interface Props {
  readings: Record<number, ReadingSample>;
  redline: number;
  redlineVerified: boolean;
  /** Link is down: everything shown is the last known value. */
  linkDown: boolean;
  /** Fresh values stopped on purpose (scan, clear, console). */
  busy: boolean;
  supported: number[];
  health: HealthFlag[];
  pins: number[];
  traces: Record<number, Point[]>;
  trip: TripTotals;
  onResetTrip: () => void;
  sprint: SprintTimer | null;
  onSprint: (on: boolean) => void;
  onOpenData: () => void;
}

/** First of several sources that really has a value. */
const pick = (r: Props['readings'], ...keys: number[]) => keys.map((k) => r[k]).find((x) => x?.ok && x.value !== null);
const fmt = (v: number | null | undefined, digits = 0) => (v === null || v === undefined ? '--' : v.toFixed(digits));

export const show = (s?: ReadingSample) => {
  if (!s) return '--';
  if (s.text) return s.text;
  if (s.value === null) return '--';
  const a = Math.abs(s.value);
  const n = Number.isInteger(s.value) || a >= 1000 ? String(Math.round(s.value)) : s.value.toFixed(a < 10 ? 2 : 1);
  return `${n}${s.unit ? ` ${s.unit}` : ''}`;
};

/** The air's trip: outside, through the intake into the engine, and in the cabin. */
const AirPath: React.FC<{ r: Props['readings']; supported: number[]; stopped: boolean }> = ({ r, supported, stopped }) => {
  const maf = pick(r, 0x10, toyotaKey('MAF2'));
  const outside = pick(r, 0x46, toyotaKey('OUTSIDE'), toyotaKey('OUTADJ'));
  const intake = pick(r, 0x0f);
  const cabin = pick(r, toyotaKey('CABIN'));
  const flow = maf?.value ?? 0;
  const Temp = ({ label, s }: { label: string; s?: ReadingSample }) => (
    <div className="min-w-0">
      <div className="text-[13px]" style={{ color: C.dim }}>{label}</div>
      <div className="text-[24px] font-bold tabular-nums leading-tight" style={{ color: s ? C.text : C.dim }}>
        {s ? <>{fmt(s.value, 0)}<span className="text-[14px] font-normal" style={{ color: C.dim }}> {s.unit}</span></> : '--'}
      </div>
      <div className="text-[12px]" style={{ color: C.dim }}>{!s ? 'no reply' : s.source === 'toyota' ? 'unconfirmed' : ''}</div>
    </div>
  );
  return (
    <Card aria-label="Air">
      <div className="flex items-end justify-between">
        <div>
          <div className="text-[13px]" style={{ color: C.dim }}>Air into the engine</div>
          <div className="text-[40px] font-bold tabular-nums leading-none mt-1" style={{ color: maf ? C.text : C.dim }}>
            {fmt(maf?.value, 1)}<span className="text-[16px] font-normal ml-1" style={{ color: C.dim }}>g/s</span>
          </div>
        </div>
        <div className="text-[12px] text-right" style={{ color: C.dim }}>
          {maf ? '' : supported.length && !supported.includes(0x10) ? 'This car has not listed an airflow sensor' : 'Waiting for the sensor'}
        </div>
      </div>
      <svg viewBox="0 0 320 34" className="w-full my-3" aria-hidden="true">
        {[0, 1, 2].map((i) => {
          const d = `M0 ${7 + i * 10}C70 ${7 + i * 10} 90 ${17 + (i - 1) * 4} 160 ${17 + (i - 1) * 4}S260 ${7 + i * 10} 320 ${7 + i * 10}`;
          return (
            <g key={i} fill="none" strokeLinecap="round">
              <path d={d} stroke="#22304A" strokeWidth="4" />
              <path
                d={d}
                stroke={C.gold}
                strokeWidth="4"
                strokeDasharray="22 58"
                className="air"
                style={{ opacity: maf ? Math.min(1, 0.35 + flow / 60) : 0, animationDuration: `${Math.max(0.35, 3.2 / (1 + flow / 8)).toFixed(2)}s`, animationPlayState: stopped || flow === 0 ? 'paused' : 'running' }}
              />
            </g>
          );
        })}
      </svg>
      <div className="grid grid-cols-3 gap-3">
        <Temp label="Outside" s={outside} />
        <Temp label="Intake" s={intake} />
        <Temp label="Cabin" s={cabin} />
      </div>
    </Card>
  );
};

const Tile: React.FC<{ label: string; s?: ReadingSample; tone?: string; points?: Point[]; onOpen: () => void }> = ({ label, s, tone = C.text, points, onOpen }) => (
  <button type="button" onClick={onOpen} className="rounded-2xl p-3 min-w-0 text-left active:scale-[0.98] transition-transform" style={{ background: C.card, border: `1px solid ${C.line}` }}>
    <div className="text-[13px] leading-snug" style={{ color: C.dim }}>{label}</div>
    <div className="text-[21px] font-semibold tabular-nums mt-0.5 break-words leading-tight" style={{ color: s ? tone : C.dim }}>{show(s)}</div>
    <Spark points={points} />
  </button>
);

const Figure: React.FC<{ label: string; value: string; unit: string }> = ({ label, value, unit }) => (
  <div className="min-w-0">
    <div className="text-[13px]" style={{ color: C.dim }}>{label}</div>
    <div className="text-[22px] font-semibold tabular-nums leading-tight">{value}<span className="text-[13px] font-normal" style={{ color: C.dim }}> {unit}</span></div>
  </div>
);

const Trip: React.FC<{ trip: TripTotals; maf?: number | null; speed?: number | null; onReset: () => void }> = ({ trip, maf, speed, onReset }) => {
  const lph = maf === null || maf === undefined ? null : litresPerHour(maf);
  const rolling = (speed ?? 0) >= 5;
  return (
    <Card>
      <div className="flex items-center justify-between -mt-2">
        <h3 className="text-[15px] font-semibold">This trip</h3>
        <Btn tone="ghost" className="-mr-4" onClick={onReset}>Reset</Btn>
      </div>
      <div className="grid grid-cols-3 gap-3 mt-1">
        <Figure label="Using now" value={lph === null ? '--' : rolling ? Math.min(99, (lph / speed!) * 100).toFixed(1) : lph.toFixed(1)} unit={rolling ? 'L/100' : 'L/h'} />
        <Figure label="Average" value={trip.per100 === null ? '--' : trip.per100.toFixed(1)} unit="L/100" />
        <Figure label="Distance" value={trip.km.toFixed(1)} unit="km" />
      </div>
      <p className="text-[12px] mt-2" style={{ color: C.dim }}>Fuel is worked out from the airflow, so treat it as an estimate.</p>
    </Card>
  );
};

const Sprint: React.FC<{ sprint: SprintTimer | null; onSprint: (on: boolean) => void; disabled: boolean }> = ({ sprint, onSprint, disabled }) => {
  const [, tick] = useState(0);
  const running = sprint?.state === 'running';
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => tick((n) => n + 1), 50);
    return () => clearInterval(t);
  }, [running]);
  const done = sprint?.state === 'done';
  const text = !sprint ? 'Times the car from a stop. Closed road only.' : { 'waiting-stop': 'Stop the car first.', ready: 'Ready. Starts when the car moves.', running: 'Timing', done: `Accurate to about ${sprint.margin?.toFixed(1)} s`, aborted: 'Stopped before 100. Try again.' }[sprint.state];
  return (
    <Card className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <h3 className="text-[15px] font-semibold">0 to 100 km/h</h3>
        {(running || done) && <div className="text-[34px] font-semibold tabular-nums leading-none mt-1" style={{ color: done ? C.gold : C.text }}>{sprint!.elapsed(Date.now()).toFixed(1)}<span className="text-[15px] font-normal" style={{ color: C.dim }}> s</span></div>}
        <p role="status" className="text-[13px] mt-0.5" style={{ color: C.dim }}>{text}</p>
      </div>
      <Btn className="shrink-0" disabled={disabled && !sprint} onClick={() => onSprint(!sprint || done || sprint.state === 'aborted')}>{!sprint ? 'Start' : done || sprint.state === 'aborted' ? 'Again' : 'Cancel'}</Btn>
    </Card>
  );
};

export const Dashboard: React.FC<Props> = ({ readings: r, redline, redlineVerified, linkDown, busy, supported, health, pins, traces, trip, onResetTrip, sprint, onSprint, onOpenData }) => {
  const [open, setOpen] = useState<{ label: string; key: number } | null>(null);
  const dim = linkDown || busy;
  const flag = (key: string) => {
    const l = health.find((h) => h.key === key)?.level;
    return l === 'fault' ? C.red : l === 'watch' ? C.amber : C.text;
  };
  const alerts = health.filter((h) => h.level !== 'ok');
  const coolant = pick(r, 0x05)?.value ?? null;
  const volts = pick(r, 0x42)?.value ?? null;
  const speed = pick(r, 0x0d)?.value ?? null;
  const tiles: [string, number, string?][] = [
    ['Throttle', 0x11],
    ['Engine load', 0x04],
    ['Fuel trim now', 0x06, flag('trim1')],
    ['Fuel trim learned', 0x07, flag('trim1')],
    ['Bank 2 trim now', 0x08, flag('trim2')],
    ['Bank 2 trim learned', 0x09, flag('trim2')],
    ['Ignition timing', 0x0e],
    ...pins.map((k): [string, number] => [r[k]?.name ?? 'Pinned reading', k]),
  ];
  const fade = { opacity: dim ? 0.45 : 1, transition: 'opacity 200ms' };
  return (
    <section className="p-4 grid gap-3 max-w-5xl mx-auto md:grid-cols-2 md:items-start">
      <div className="grid gap-3" style={fade}>
        <Dial
          rpm={pick(r, 0x0c)?.value ?? null}
          speed={speed}
          redline={redline}
          left={{ label: 'coolant °C', value: coolant, text: fmt(coolant), min: 20, max: 130, good: [80, 100], tone: flag('ect') }}
          right={{ label: 'battery V', value: volts, text: fmt(volts, 1), min: 10, max: 16, good: [12.2, 14.8], tone: flag('volt') }}
        />
        {alerts.length > 0 && (
          <Card style={{ borderColor: 'rgba(245,177,76,0.4)' }}>
            <ul className="grid gap-2">
              {alerts.map((h) => (
                <li key={h.key} className="text-[14px] leading-snug" style={{ color: C.soft }}>
                  <b style={{ color: h.level === 'fault' ? C.red : C.amber }}>{h.label}.</b> {h.detail}
                </li>
              ))}
            </ul>
          </Card>
        )}
        <AirPath r={r} supported={supported} stopped={dim} />
      </div>
      <div className="grid gap-3" style={fade}>
        <Trip trip={trip} maf={pick(r, 0x10, toyotaKey('MAF2'))?.value} speed={speed} onReset={onResetTrip} />
        <Sprint sprint={sprint} onSprint={onSprint} disabled={dim} />
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
          {tiles.filter(([, k]) => r[k] || pins.includes(k)).map(([label, k, tone]) => (
            <Tile key={k} label={label} s={r[k]?.ok ? r[k] : undefined} tone={tone} points={traces[k]} onOpen={() => setOpen({ label, key: k })} />
          ))}
        </div>
        <Btn onClick={onOpenData}>See every reading</Btn>
        {!redlineVerified && (
          <p className="text-[12px]" style={{ color: C.dim }}>The red zone starts at {redline} rpm. That figure is not confirmed by Lexus for this engine, so trust the one on your own dashboard.</p>
        )}
      </div>
      {open && (
        <Sheet title={open.label} onClose={() => setOpen(null)}>
          <div className="text-[34px] font-semibold tabular-nums leading-none">{show(r[open.key])}</div>
          <BigGraph points={traces[open.key]} unit={r[open.key]?.unit ?? ''} />
          <Btn onClick={() => setOpen(null)}>Close</Btn>
        </Sheet>
      )}
    </section>
  );
};

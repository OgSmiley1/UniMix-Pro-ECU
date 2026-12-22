import React from 'react';
import type { ReadingSample } from '../../lib/obd/modes';
import { toyotaKey } from '../../lib/obd/extras';
import type { HealthFlag } from '../../lib/vehicles/health';
import { Btn, C, Card } from './ui';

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

const Tach: React.FC<{ rpm: number | null; speed: number | null; redline: number }> = ({ rpm, speed, redline }) => {
  const max = Math.ceil((redline + 500) / 1000) * 1000;
  const A0 = 150;
  const SWEEP = 240;
  const cx = 160, cy = 150, r = 128;
  const at = (v: number, rad = r) => {
    const a = ((A0 + (Math.min(v, max) / max) * SWEEP) * Math.PI) / 180;
    return [cx + rad * Math.cos(a), cy + rad * Math.sin(a)] as const;
  };
  const arc = (from: number, to: number) => {
    const [x1, y1] = at(from), [x2, y2] = at(to);
    return `M${x1.toFixed(1)} ${y1.toFixed(1)}A${r} ${r} 0 ${((to - from) / max) * SWEEP > 180 ? 1 : 0} 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  };
  const hot = rpm !== null && rpm >= redline;
  const [hx, hy] = at(rpm ?? 0);
  return (
    <svg viewBox="0 0 320 232" className="w-full max-w-[460px] mx-auto block" role="img" aria-label={`Speed ${fmt(speed)} km/h, engine ${fmt(rpm)} rpm`}>
      <path d={arc(0, max)} fill="none" stroke="#1B2B30" strokeWidth="14" strokeLinecap="round" />
      <path d={arc(redline, max)} fill="none" stroke="#6E2F33" strokeWidth="14" strokeLinecap="round" />
      {rpm !== null && rpm > 0 && <path d={arc(0, rpm)} fill="none" stroke={hot ? C.red : C.teal} strokeWidth="14" strokeLinecap="round" />}
      {rpm !== null && <circle cx={hx} cy={hy} r="4" fill={C.bg} />}
      {Array.from({ length: max / 1000 + 1 }, (_, i) => {
        const [x, y] = at(i * 1000, r - 23);
        return <text key={i} x={x} y={y + 4} textAnchor="middle" fontSize="12" fontWeight="600" fill={i * 1000 >= redline ? C.red : C.dim}>{i}</text>;
      })}
      <text x={cx} y={cy + 6} textAnchor="middle" fontSize="78" fontWeight="700" letterSpacing="-3" fill={C.text} className="tabular-nums">{fmt(speed)}</text>
      <text x={cx} y={cy + 28} textAnchor="middle" fontSize="13" fill={C.dim}>km/h</text>
      <text x={cx} y={cy + 66} textAnchor="middle" fontSize="24" fontWeight="700" fill={hot ? C.red : C.text} className="tabular-nums">
        {fmt(rpm)}<tspan fontSize="13" fontWeight="400" fill={C.dim} dx="5">rpm</tspan>
      </text>
    </svg>
  );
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
              <path d={d} stroke="#1B2B30" strokeWidth="4" />
              <path
                d={d}
                stroke={C.teal}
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

export const Tile: React.FC<{ label: string; s?: ReadingSample; tone?: string; note?: string }> = ({ label, s, tone = C.text, note }) => (
  <div className="rounded-2xl p-3 min-w-0" style={{ background: C.card, border: `1px solid ${C.line}` }}>
    <div className="text-[13px] leading-snug" style={{ color: C.dim }}>{label}</div>
    <div className="text-[20px] font-bold tabular-nums mt-1 break-words leading-tight" style={{ color: s ? tone : C.dim }}>{show(s)}</div>
    {note && <div className="text-[12px] mt-0.5" style={{ color: C.dim }}>{note}</div>}
  </div>
);

export const Dashboard: React.FC<Props> = ({ readings: r, redline, redlineVerified, linkDown, busy, supported, health, pins, onOpenData }) => {
  const dim = linkDown || busy;
  const flag = (key: string) => {
    const l = health.find((h) => h.key === key)?.level;
    return l === 'fault' ? C.red : l === 'watch' ? C.amber : C.text;
  };
  const alerts = health.filter((h) => h.level !== 'ok');
  const trim = (short: number, long: number): ReadingSample | undefined => {
    const a = pick(r, short), b = pick(r, long);
    return a && b ? { ...a, value: a.value! + b.value!, text: undefined } : undefined;
  };
  const has2 = !!r[0x08] || !!r[0x09];
  return (
    <section className="p-4 grid gap-3 max-w-5xl mx-auto md:grid-cols-2 md:items-start">
      <div className="grid gap-3" style={{ opacity: dim ? 0.45 : 1, transition: 'opacity 200ms' }}>
        <Tach rpm={pick(r, 0x0c)?.value ?? null} speed={pick(r, 0x0d)?.value ?? null} redline={redline} />
        <AirPath r={r} supported={supported} stopped={dim} />
      </div>
      <div className="grid gap-3" style={{ opacity: dim ? 0.45 : 1, transition: 'opacity 200ms' }}>
        {alerts.length > 0 && (
          <Card style={{ borderColor: 'rgba(242,182,74,0.35)' }}>
            <ul className="grid gap-2">
              {alerts.map((h) => (
                <li key={h.key} className="text-[14px] leading-snug" style={{ color: C.soft }}>
                  <b style={{ color: h.level === 'fault' ? C.red : C.amber }}>{h.label}.</b> {h.detail}
                </li>
              ))}
            </ul>
          </Card>
        )}
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-2 lg:grid-cols-3 gap-3">
          <Tile label="Coolant" s={pick(r, 0x05)} tone={flag('ect')} />
          <Tile label="Battery" s={pick(r, 0x42)} tone={flag('volt')} note={r[0x42]?.source === 'adapter' ? 'at the OBD plug' : undefined} />
          <Tile label="Throttle" s={pick(r, 0x11)} />
          <Tile label="Engine load" s={pick(r, 0x04)} />
          <Tile label={has2 ? 'Fuel trim, bank 1' : 'Fuel trim'} s={trim(0x06, 0x07)} tone={flag('trim1')} />
          {has2 && <Tile label="Fuel trim, bank 2" s={trim(0x08, 0x09)} tone={flag('trim2')} />}
          <Tile label="Ignition timing" s={pick(r, 0x0e)} />
          {pins.map((k) => <Tile key={k} label={r[k]?.name ?? 'Pinned reading'} s={r[k]} />)}
        </div>
        <Btn onClick={onOpenData}>See every reading</Btn>
        {!redlineVerified && (
          <p className="text-[12px]" style={{ color: C.dim }}>The red zone starts at {redline} rpm. That figure is not confirmed by Lexus for this engine, so trust the one on your own dashboard.</p>
        )}
      </div>
    </section>
  );
};

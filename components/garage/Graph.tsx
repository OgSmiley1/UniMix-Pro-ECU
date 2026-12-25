import React from 'react';
import { C } from './ui';

export interface Point {
  t: number;
  v: number;
}

const path = (pts: Point[], w: number, h: number, t0: number, t1: number, lo: number, hi: number) =>
  pts.map((p, i) => `${i ? 'L' : 'M'}${(((p.t - t0) / Math.max(1, t1 - t0)) * w).toFixed(1)} ${(h - ((p.v - lo) / (hi - lo)) * h).toFixed(1)}`).join('');

const range = (pts: Point[]) => {
  const vs = pts.map((p) => p.v);
  const lo = Math.min(...vs);
  const hi = Math.max(...vs);
  // A flat line sits in the middle instead of on the edge.
  const pad = hi === lo ? Math.max(1, Math.abs(hi) * 0.1) : (hi - lo) * 0.08;
  return { lo, hi, a: lo - pad, b: hi + pad };
};

export const Spark: React.FC<{ points?: Point[] }> = ({ points }) => {
  if (!points || points.length < 3) return <div className="h-6" />;
  const { a, b } = range(points);
  return (
    <svg viewBox="0 0 100 24" preserveAspectRatio="none" className="w-full h-6 mt-1 block" aria-hidden="true">
      <path d={path(points, 100, 23, points[0].t, points[points.length - 1].t, a, b)} fill="none" stroke={C.gold} strokeOpacity="0.75" strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
};

/** The last two minutes of one reading, with its lowest and highest value. */
export const BigGraph: React.FC<{ points?: Point[]; unit: string }> = ({ points, unit }) => {
  if (!points || points.length < 3) return <p className="text-[14px]" style={{ color: C.dim }}>The graph starts after a few values.</p>;
  const { lo, hi, a, b } = range(points);
  const secs = Math.round((points[points.length - 1].t - points[0].t) / 1000);
  const f = (v: number) => (Number.isInteger(v) ? v : v.toFixed(Math.abs(v) < 10 ? 2 : 1));
  return (
    <figure className="grid gap-2">
      <svg viewBox="0 0 320 140" preserveAspectRatio="none" className="w-full h-40 rounded-xl" style={{ background: C.bg }} role="img" aria-label={`From ${f(lo)} to ${f(hi)} ${unit}`}>
        {[35, 70, 105].map((y) => <line key={y} x1="0" x2="320" y1={y} y2={y} stroke="rgba(160,185,230,0.1)" vectorEffect="non-scaling-stroke" />)}
        <path d={path(points, 320, 140, points[0].t, points[points.length - 1].t, a, b)} fill="none" stroke={C.gold} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      </svg>
      <figcaption className="flex justify-between text-[13px] tabular-nums" style={{ color: C.soft }}>
        <span>Lowest {f(lo)} {unit}</span>
        <span>last {secs} s</span>
        <span>Highest {f(hi)} {unit}</span>
      </figcaption>
    </figure>
  );
};

import React, { useEffect, useRef, useState } from 'react';
import { C } from './ui';

/** Follow a value the way a real hand does: quickly, without jumps. */
function useHand(target: number | null): number | null {
  const [shown, setShown] = useState(target);
  const now = useRef(target);
  useEffect(() => {
    if (target === null || now.current === null || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      now.current = target;
      setShown(target);
      return;
    }
    let frame = 0;
    let last = performance.now();
    const step = (t: number) => {
      const k = 1 - Math.exp(-(t - last) / 90);
      last = t;
      const next = now.current! + (target - now.current!) * k;
      const done = Math.abs(target - next) < 0.5;
      now.current = done ? target : next;
      setShown(now.current);
      if (!done) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return shown;
}

const CX = 180;
const CY = 180;
const A0 = 135;
const SWEEP = 270;
const at = (deg: number, r: number, cx = CX, cy = CY) => {
  const a = (deg * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)] as const;
};
const arc = (from: number, to: number, r: number, cx = CX, cy = CY) => {
  const [x1, y1] = at(from, r, cx, cy);
  const [x2, y2] = at(to, r, cx, cy);
  return `M${x1.toFixed(2)} ${y1.toFixed(2)}A${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
};

interface Sub {
  label: string;
  value: number | null;
  text: string;
  min: number;
  max: number;
  /** Normal range, drawn as a lighter arc. */
  good: [number, number];
  tone: string;
}

const SubDial: React.FC<Sub & { cx: number }> = ({ cx, label, value, text, min, max, good, tone }) => {
  const cy = 232;
  const v = useHand(value === null ? null : ((Math.min(max, Math.max(min, value)) - min) / (max - min)) * 1000);
  const deg = (x: number) => A0 + ((x - min) / (max - min)) * SWEEP;
  const [hx, hy] = at(A0 + ((v ?? 0) / 1000) * SWEEP, 32, cx, cy);
  return (
    <g>
      <circle cx={cx} cy={cy} r="37" fill="#0A111E" stroke="rgba(160,185,230,0.16)" />
      <path d={arc(A0, A0 + SWEEP, 32, cx, cy)} fill="none" stroke="#22304A" strokeWidth="2.5" strokeLinecap="round" />
      <path d={arc(deg(good[0]), deg(good[1]), 32, cx, cy)} fill="none" stroke="#5F7396" strokeWidth="2.5" strokeLinecap="round" />
      {v !== null && <circle cx={hx} cy={hy} r="4" fill={tone === C.text ? C.gold : tone} />}
      <text x={cx} y={cy + 3} textAnchor="middle" fontSize="17" fontWeight="650" fill={value === null ? C.dim : tone}>{text}</text>
      <text x={cx} y={cy + 17} textAnchor="middle" fontSize="9.5" fill={C.dim}>{label}</text>
    </g>
  );
};

/** One dial: engine speed on the rim, road speed in the middle, two small registers below. */
export const Dial: React.FC<{ rpm: number | null; speed: number | null; redline: number; left: Sub; right: Sub }> = ({ rpm, speed, redline, left, right }) => {
  const max = Math.ceil((redline + 500) / 1000) * 1000;
  const hand = useHand(rpm);
  const deg = (v: number) => A0 + (Math.min(v, max) / max) * SWEEP;
  const hot = rpm !== null && rpm >= redline;
  return (
    <div className="dial relative mx-auto w-full" role="img" aria-label={`Speed ${speed ?? 'unknown'} km/h, engine ${rpm === null ? 'unknown' : Math.round(rpm)} rpm`}>
      <svg viewBox="0 0 360 360" className="relative block w-full h-full">
        <circle cx={CX} cy={CY} r="177" fill="none" stroke="#E8C89A" strokeOpacity="0.45" strokeWidth="1.5" />
        <path d={arc(deg(redline), A0 + SWEEP, 166)} fill="none" stroke={C.red} strokeWidth="7" opacity="0.85" />
        {Array.from({ length: max / 100 + 1 }, (_, i) => {
          const v = i * 100;
          const big = v % 1000 === 0;
          const mid = v % 500 === 0;
          const [x1, y1] = at(deg(v), 170);
          const [x2, y2] = at(deg(v), big ? 153 : mid ? 158 : 163);
          return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke={big ? C.text : '#8FA0BF'} strokeWidth={big ? 3 : 1} strokeLinecap="round" />;
        })}
        {Array.from({ length: max / 1000 + 1 }, (_, i) => {
          const [x, y] = at(deg(i * 1000), 137);
          return <text key={i} x={x} y={y + 7} textAnchor="middle" fontSize="20" fontWeight="600" fill={i * 1000 >= redline ? C.red : C.text}>{i}</text>;
        })}
        <text x={CX} y="177" textAnchor="middle" fontSize="92" fontWeight="600" letterSpacing="-4" fill={speed === null ? C.dim : C.text} style={{ fontStretch: '88%' }}>{speed === null ? '--' : Math.round(speed)}</text>
        <text x={CX} y="102" textAnchor="middle" fontSize="13" fill={C.dim}>km/h</text>
        <SubDial cx={128} {...left} />
        <SubDial cx={232} {...right} />
        <text x={CX} y="318" textAnchor="middle" fontSize="27" fontWeight="650" fill={hot ? C.red : C.text}>{rpm === null ? '--' : Math.round(rpm)}</text>
        <text x={CX} y="336" textAnchor="middle" fontSize="12" fill={C.dim}>rpm</text>
        {hand !== null && (
          <g transform={`rotate(${deg(hand)} ${CX} ${CY})`}>
            <path d={`M${CX + 112} ${CY - 3.2}L${CX + 172} ${CY - 1}L${CX + 172} ${CY + 1}L${CX + 112} ${CY + 3.2}Z`} fill={hot ? C.red : C.gold} />
            <circle cx={CX + 112} cy={CY} r="5" fill={hot ? C.red : C.gold} />
          </g>
        )}
      </svg>
    </div>
  );
};

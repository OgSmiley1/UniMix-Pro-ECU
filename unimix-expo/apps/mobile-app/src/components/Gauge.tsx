import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Path, Polyline } from 'react-native-svg';
import { colors } from '../ui';

const START = 135; // degrees, 0 = right, clockwise
const SWEEP = 270;

function polar(cx: number, cy: number, r: number, deg: number): { x: number; y: number } {
  const rad = (deg * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function arc(cx: number, cy: number, r: number, from: number, to: number): string {
  const a = polar(cx, cy, r, from);
  const b = polar(cx, cy, r, to);
  const large = to - from > 180 ? 1 : 0;
  return `M ${a.x} ${a.y} A ${r} ${r} 0 ${large} 1 ${b.x} ${b.y}`;
}

interface GaugeProps {
  value: number | undefined;
  max: number;
  label: string;
  unit: string;
  size?: number;
  digits?: number;
  /** Fraction of the scale where the warning zone starts (e.g. redline). */
  warnFrom?: number;
  /** Highest value seen, drawn as a thin marker. */
  peak?: number;
}

/** Instrument-cluster style arc gauge. */
export function Gauge({ value, max, label, unit, size = 170, digits = 0, warnFrom, peak }: GaugeProps): React.JSX.Element {
  const c = size / 2;
  const r = size / 2 - 12;
  const frac = value === undefined ? 0 : Math.max(0, Math.min(1, value / max));
  const end = START + SWEEP * frac;
  const inWarn = warnFrom !== undefined && frac >= warnFrom;
  const ticks = Array.from({ length: 11 }, (_, i) => START + (SWEEP * i) / 10);
  const peakDeg = peak !== undefined ? START + SWEEP * Math.max(0, Math.min(1, peak / max)) : undefined;
  return (
    <View style={{ width: size, height: size * 0.86, alignItems: 'center' }}>
      <Svg width={size} height={size}>
        <Path d={arc(c, c, r, START, START + SWEEP)} stroke={colors.border} strokeWidth={10} fill="none" strokeLinecap="round" />
        {warnFrom !== undefined && (
          <Path d={arc(c, c, r, START + SWEEP * warnFrom, START + SWEEP)} stroke="#4A1F24" strokeWidth={10} fill="none" />
        )}
        {frac > 0.001 && (
          <Path d={arc(c, c, r, START, end)} stroke={inWarn ? colors.danger : colors.accent} strokeWidth={10} fill="none" strokeLinecap="round" />
        )}
        {ticks.map((deg, i) => {
          const a = polar(c, c, r - 10, deg);
          const b = polar(c, c, r - (i % 5 === 0 ? 20 : 15), deg);
          return <Line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={colors.muted} strokeWidth={i % 5 === 0 ? 2 : 1} />;
        })}
        {peakDeg !== undefined && (() => {
          const a = polar(c, c, r + 6, peakDeg);
          const b = polar(c, c, r - 6, peakDeg);
          return <Line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={colors.warn} strokeWidth={3} />;
        })()}
        <Circle cx={c} cy={c} r={3} fill={colors.border} />
      </Svg>
      <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', paddingBottom: size * 0.06 }]}>
        <Text style={[styles.value, { fontSize: size * 0.22, color: inWarn ? colors.danger : colors.text }]}>
          {value === undefined ? '—' : value.toFixed(digits)}
        </Text>
        <Text style={styles.unit}>{unit}</Text>
        <Text style={styles.label}>{label}</Text>
      </View>
    </View>
  );
}

interface SparkProps {
  data: number[];
  width: number;
  height?: number;
  color?: string;
  min?: number;
  max?: number;
  /** Draw a reference line, e.g. 14.7 for AFR. */
  reference?: number;
}

/** Real-time line graph of the last N values. */
export function Sparkline({ data, width, height = 56, color = colors.accent, min, max, reference }: SparkProps): React.JSX.Element {
  const lo = min ?? Math.min(...data, reference ?? Infinity);
  const hi = max ?? Math.max(...data, reference ?? -Infinity);
  const span = hi - lo || 1;
  const y = (v: number): number => height - 4 - ((v - lo) / span) * (height - 8);
  const step = data.length > 1 ? width / (data.length - 1) : width;
  const points = data.map((v, i) => `${(i * step).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  return (
    <Svg width={width} height={height}>
      {reference !== undefined && reference >= lo && reference <= hi && (
        <Line x1={0} x2={width} y1={y(reference)} y2={y(reference)} stroke={colors.border} strokeWidth={1} strokeDasharray="4,4" />
      )}
      {data.length > 1 && <Polyline points={points} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />}
    </Svg>
  );
}

const styles = StyleSheet.create({
  value: { fontWeight: '800', fontVariant: ['tabular-nums'] },
  unit: { color: colors.muted, fontSize: 12, marginTop: -2 },
  label: { color: colors.muted, fontSize: 11, fontWeight: '700', letterSpacing: 1, textTransform: 'uppercase', marginTop: 2 },
});

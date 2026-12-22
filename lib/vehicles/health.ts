import type { ReadingSample } from '../obd/modes';
import { VariantThresholds } from './lexus-is';

export type FlagLevel = 'ok' | 'watch' | 'fault';

export interface HealthFlag {
  key: string;
  label: string;
  level: FlagLevel;
  detail: string;
}

const v = (r: Record<number, ReadingSample>, pid: number): number | null =>
  r[pid]?.ok && typeof r[pid].value === 'number' ? (r[pid].value as number) : null;

/**
 * Compares live readings against the engine's normal ranges. Only judges
 * what was actually read; a reading that is missing produces no flag.
 * Fuel trim is judged as short + long term per bank, the way ECUs do.
 */
export function evaluateHealth(r: Record<number, ReadingSample>, t: VariantThresholds): HealthFlag[] {
  const out: HealthFlag[] = [];
  const rpm = v(r, 0x0c);
  const running = rpm !== null && rpm > 400;

  const ect = v(r, 0x05);
  if (ect !== null) {
    const [lo, hi] = t.coolantNormalC;
    if (ect >= t.coolantHotC) out.push({ key: 'ect', label: 'Coolant', level: 'fault', detail: `${ect} °C: overheating (limit ${t.coolantHotC} °C). Stop and let it cool.` });
    else if (ect > hi) out.push({ key: 'ect', label: 'Coolant', level: 'watch', detail: `${ect} °C: above the normal ${lo}–${hi} °C.` });
    else if (ect < lo) out.push({ key: 'ect', label: 'Coolant', level: 'ok', detail: `${ect} °C: not fully warm yet (normal ${lo}–${hi} °C). Judge trims only once warm.` });
    else out.push({ key: 'ect', label: 'Coolant', level: 'ok', detail: `${ect} °C: normal.` });
  }

  const volt = v(r, 0x42);
  if (volt !== null) {
    // The adapter measures at the OBD plug and clones are only roughly accurate.
    const slack = r[0x42].source === 'adapter' ? 0.4 : 0;
    const lo = t.chargingV[0] - slack;
    const hi = t.chargingV[1] + slack;
    if (running) {
      if (volt < lo) out.push({ key: 'volt', label: 'Charging', level: 'watch', detail: `${volt.toFixed(1)} V with the engine running: below ${lo} V. Check the alternator, belt and battery terminals.` });
      else if (volt > hi) out.push({ key: 'volt', label: 'Charging', level: 'fault', detail: `${volt.toFixed(1)} V: overcharging (above ${hi} V).` });
      else out.push({ key: 'volt', label: 'Charging', level: 'ok', detail: `${volt.toFixed(1)} V: normal charging.` });
    } else if (volt < t.batteryLowV) {
      out.push({ key: 'volt', label: 'Battery', level: 'watch', detail: `${volt.toFixed(1)} V engine off: battery is low (below ${t.batteryLowV} V).` });
    }
  }

  for (const [bank, s, l] of [
    [1, 0x06, 0x07],
    [2, 0x08, 0x09],
  ] as const) {
    const st = v(r, s);
    const lt = v(r, l);
    if (st === null && lt === null) continue;
    const total = (st ?? 0) + (lt ?? 0);
    const a = Math.abs(total);
    const dir = total > 0 ? 'adding fuel (lean condition: often a vacuum leak, dirty MAF or weak fuel supply)' : 'removing fuel (rich condition: often a leaking injector or high fuel pressure)';
    const level: FlagLevel = !running || (ect !== null && ect < t.coolantNormalC[0]) ? 'ok' : a >= t.fuelTrimFaultPct ? 'fault' : a >= t.fuelTrimWarnPct ? 'watch' : 'ok';
    out.push({
      key: `trim${bank}`,
      label: `Fuel trim bank ${bank}`,
      level,
      detail: `${total >= 0 ? '+' : ''}${total.toFixed(1)}% total${a >= t.fuelTrimWarnPct ? `: ${dir}` : ''}.`,
    });
  }
  // One bank far off the other points at that bank (leak or injector on one side).
  const b1 = (v(r, 0x06) ?? 0) + (v(r, 0x07) ?? 0);
  const b2 = (v(r, 0x08) ?? 0) + (v(r, 0x09) ?? 0);
  if (running && v(r, 0x07) !== null && v(r, 0x09) !== null && Math.abs(b1 - b2) >= t.fuelTrimWarnPct) {
    out.push({ key: 'bankdiff', label: 'Bank balance', level: 'watch', detail: `Bank 1 and bank 2 differ by ${Math.abs(b1 - b2).toFixed(1)}%: look for a problem on one side only (intake gasket, injector, O2 sensor).` });
  }

  if (running && rpm !== null && (v(r, 0x0d) ?? 0) === 0 && ect !== null && ect >= t.coolantNormalC[0]) {
    const [lo, hi] = t.idleRpm;
    if (rpm < lo - 100 || rpm > hi + 150) out.push({ key: 'idle', label: 'Idle', level: 'watch', detail: `${Math.round(rpm)} rpm warm idle (normal ${lo}–${hi}; higher with A/C on).` });
  }
  return out;
}

import { compileFormula } from './formula';

/**
 * SAE J1979 Mode 01 catalogue. Each value is a formula over the reply bytes
 * (A, B, C, D), so any built-in reading can be opened and edited in the app.
 */
export interface PidDef {
  pid: number;
  name: string;
  short: string;
  unit: string;
  bytes: number;
  formula: string;
  decode: (b: number[]) => number | null;
  /** Expected min/max for sanity-marking suspicious readings. */
  range?: [number, number];
  /** Status readings that are words, not a quantity. */
  text?: (b: number[]) => string;
}

type Row = [pid: number, short: string, name: string, unit: string, bytes: number, formula: string, min: number, max: number];

const TEMP = 'A-40';
const PCT = 'A*100/255';
const TRIM = '(A-128)*100/128';
const WORD = 'A*256+B';
const CAT = '(A*256+B)/10-40';

const ROWS: Row[] = [
  [0x04, 'LOAD', 'Calculated engine load', '%', 1, PCT, 0, 100],
  [0x05, 'ECT', 'Engine coolant temperature', '°C', 1, TEMP, -40, 215],
  [0x06, 'STFT1', 'Short-term fuel trim (bank 1)', '%', 1, TRIM, -100, 99.2],
  [0x07, 'LTFT1', 'Long-term fuel trim (bank 1)', '%', 1, TRIM, -100, 99.2],
  [0x08, 'STFT2', 'Short-term fuel trim (bank 2)', '%', 1, TRIM, -100, 99.2],
  [0x09, 'LTFT2', 'Long-term fuel trim (bank 2)', '%', 1, TRIM, -100, 99.2],
  [0x0a, 'FRP', 'Fuel pressure', 'kPa', 1, 'A*3', 0, 765],
  [0x0b, 'MAP', 'Intake manifold absolute pressure', 'kPa', 1, 'A', 0, 255],
  [0x0c, 'RPM', 'Engine RPM', 'rpm', 2, '(A*256+B)/4', 0, 16383.75],
  [0x0d, 'SPD', 'Vehicle speed', 'km/h', 1, 'A', 0, 255],
  [0x0e, 'ADV', 'Timing advance', '°', 1, 'A/2-64', -64, 63.5],
  [0x0f, 'IAT', 'Intake air temperature', '°C', 1, TEMP, -40, 215],
  [0x10, 'MAF', 'Mass air flow', 'g/s', 2, '(A*256+B)/100', 0, 655.35],
  [0x11, 'TP', 'Throttle position', '%', 1, PCT, 0, 100],
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((n): Row => {
    const bank = n <= 4 ? 1 : 2;
    const sensor = ((n - 1) % 4) + 1;
    return [0x13 + n, `O2B${bank}S${sensor}`, `O2 sensor voltage (bank ${bank} sensor ${sensor})`, 'V', 2, 'A/200', 0, 1.275];
  }),
  [0x1f, 'RUN', 'Run time since engine start', 's', 2, WORD, 0, 65535],
  [0x21, 'DMIL', 'Distance with MIL on', 'km', 2, WORD, 0, 65535],
  [0x22, 'FRPV', 'Fuel rail pressure (vacuum referenced)', 'kPa', 2, '(A*256+B)*0.079', 0, 5178],
  [0x23, 'FRPD', 'Fuel rail pressure (direct injection)', 'kPa', 2, '(A*256+B)*10', 0, 655350],
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((n): Row => [0x23 + n, `AF${n}`, `Air/fuel sensor ${n} lambda`, 'λ', 4, '(A*256+B)*2/65536', 0, 2]),
  [0x2c, 'EGR', 'Commanded EGR', '%', 1, PCT, 0, 100],
  [0x2d, 'EGRE', 'EGR error', '%', 1, TRIM, -100, 99.2],
  [0x2e, 'EVAP', 'Commanded evaporative purge', '%', 1, PCT, 0, 100],
  [0x2f, 'FUEL', 'Fuel tank level', '%', 1, PCT, 0, 100],
  [0x30, 'WARM', 'Warm-ups since codes cleared', '', 1, 'A', 0, 255],
  [0x31, 'DCLR', 'Distance since codes cleared', 'km', 2, WORD, 0, 65535],
  [0x33, 'BARO', 'Absolute barometric pressure', 'kPa', 1, 'A', 0, 255],
  ...[1, 2, 3, 4, 5, 6, 7, 8].map((n): Row => [0x33 + n, `AFC${n}`, `Air/fuel sensor ${n} lambda (wide range)`, 'λ', 4, '(A*256+B)*2/65536', 0, 2]),
  [0x3c, 'CAT11', 'Catalyst temperature (bank 1 sensor 1)', '°C', 2, CAT, -40, 6513.5],
  [0x3d, 'CAT21', 'Catalyst temperature (bank 2 sensor 1)', '°C', 2, CAT, -40, 6513.5],
  [0x3e, 'CAT12', 'Catalyst temperature (bank 1 sensor 2)', '°C', 2, CAT, -40, 6513.5],
  [0x3f, 'CAT22', 'Catalyst temperature (bank 2 sensor 2)', '°C', 2, CAT, -40, 6513.5],
  [0x42, 'VBAT', 'Control module voltage', 'V', 2, '(A*256+B)/1000', 0, 65.535],
  [0x43, 'ALOAD', 'Absolute load value', '%', 2, '(A*256+B)*100/255', 0, 25700],
  [0x44, 'LAM', 'Commanded equivalence ratio', 'λ', 2, '(A*256+B)*2/65536', 0, 2],
  [0x45, 'RTP', 'Relative throttle position', '%', 1, PCT, 0, 100],
  [0x46, 'AAT', 'Ambient air temperature', '°C', 1, TEMP, -40, 215],
  [0x47, 'TPB', 'Absolute throttle position B', '%', 1, PCT, 0, 100],
  [0x48, 'TPC', 'Absolute throttle position C', '%', 1, PCT, 0, 100],
  [0x49, 'APPD', 'Accelerator pedal position D', '%', 1, PCT, 0, 100],
  [0x4a, 'APPE', 'Accelerator pedal position E', '%', 1, PCT, 0, 100],
  [0x4b, 'APPF', 'Accelerator pedal position F', '%', 1, PCT, 0, 100],
  [0x4c, 'TAC', 'Commanded throttle actuator', '%', 1, PCT, 0, 100],
  [0x4d, 'TMIL', 'Time run with MIL on', 'min', 2, WORD, 0, 65535],
  [0x4e, 'TCLR', 'Time since codes cleared', 'min', 2, WORD, 0, 65535],
  [0x52, 'ETH', 'Ethanol fuel', '%', 1, PCT, 0, 100],
  [0x59, 'FRPA', 'Fuel rail absolute pressure', 'kPa', 2, '(A*256+B)*10', 0, 655350],
  [0x5a, 'RAPP', 'Relative accelerator pedal position', '%', 1, PCT, 0, 100],
  [0x5c, 'OIL', 'Engine oil temperature', '°C', 1, TEMP, -40, 215],
  [0x5d, 'INJT', 'Fuel injection timing', '°', 2, '(A*256+B)/128-210', -210, 302],
  [0x5e, 'FLOW', 'Engine fuel rate', 'L/h', 2, '(A*256+B)/20', 0, 3277],
  [0x61, 'TQD', 'Driver demand torque', '%', 1, 'A-125', -125, 130],
  [0x62, 'TQA', 'Actual engine torque', '%', 1, 'A-125', -125, 130],
  [0x63, 'TQR', 'Engine reference torque', 'Nm', 2, WORD, 0, 65535],
];

const FUEL_SYSTEM: Record<number, string> = {
  0: 'Off',
  1: 'Open loop: engine not warm yet',
  2: 'Closed loop: using O2 sensors',
  4: 'Open loop: load or fuel cut',
  8: 'Open loop: system fault',
  16: 'Closed loop with an O2 sensor fault',
};
const OBD_STANDARD: Record<number, string> = {
  1: 'OBD-II (CARB)', 2: 'OBD (EPA)', 3: 'OBD and OBD-II', 4: 'OBD-I', 5: 'Not OBD compliant', 6: 'EOBD (Europe)',
  7: 'EOBD and OBD-II', 8: 'EOBD and OBD', 9: 'EOBD, OBD and OBD-II', 10: 'JOBD (Japan)', 11: 'JOBD and OBD-II',
  12: 'JOBD and EOBD', 13: 'JOBD, EOBD and OBD-II',
};
const sensors = (names: string[]) => (b: number[]) => names.filter((_, i) => (b[0] >> i) & 1).join(', ') || 'None';

const STATUS: PidDef[] = [
  { pid: 0x03, name: 'Fuel system status', short: 'FSYS', unit: '', bytes: 1, formula: 'A', decode: () => null, text: (b) => FUEL_SYSTEM[b[0]] ?? `Code ${b[0]}` },
  { pid: 0x13, name: 'O2 sensors fitted', short: 'O2FIT', unit: '', bytes: 1, formula: 'A', decode: () => null, text: sensors(['B1S1', 'B1S2', 'B1S3', 'B1S4', 'B2S1', 'B2S2', 'B2S3', 'B2S4']) },
  { pid: 0x1c, name: 'OBD standard', short: 'STD', unit: '', bytes: 1, formula: 'A', decode: () => null, text: (b) => OBD_STANDARD[b[0]] ?? `Type ${b[0]}` },
  { pid: 0x1d, name: 'O2 sensors fitted', short: 'O2FIT', unit: '', bytes: 1, formula: 'A', decode: () => null, text: sensors(['B1S1', 'B1S2', 'B2S1', 'B2S2', 'B3S1', 'B3S2', 'B4S1', 'B4S2']) },
];

export const PIDS: PidDef[] = [
  ...ROWS.map(([pid, short, name, unit, bytes, formula, min, max]): PidDef => ({
    pid, short, name, unit, bytes, formula, range: [min, max], decode: compileFormula(formula),
  })),
  ...STATUS,
].sort((a, b) => a.pid - b.pid);

export const PID_BY_CODE = new Map(PIDS.map((p) => [p.pid, p] as const));

/** Bitmaps and one-off status words that are not live readings. */
export const NOT_LIVE = new Set([0x00, 0x01, 0x02, 0x20, 0x40, 0x41, 0x60, 0x80, 0xa0, 0xc0]);

/** Mode 01 PID 00 / 20 / 40 / 60 return 32-bit supported-PID bitmaps. */
export function decodeSupportedBitmap(start: number, bytes: number[]): number[] {
  const out: number[] = [];
  if (bytes.length < 4) return out;
  for (let i = 0; i < 32; i++) {
    if ((bytes[i >> 3] >> (7 - (i % 8))) & 1) out.push(start + i + 1);
  }
  return out;
}

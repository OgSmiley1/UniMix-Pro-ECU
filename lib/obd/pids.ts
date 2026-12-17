/**
 * SAE J1979 Mode 01 PID catalogue with decoders that produce engineering
 * values in SI units. Every entry includes the response byte count so the
 * ELM session can validate frames it reads.
 */
export interface PidDef {
  pid: number;
  name: string;
  short: string;
  unit: string;
  bytes: number;
  decode: (b: number[]) => number | null;
  /** Expected min/max for sanity-marking suspicious readings. */
  range?: [number, number];
}

const A = 0,
  B = 1,
  C = 2,
  D = 3;

export const PIDS: PidDef[] = [
  {
    pid: 0x04,
    name: 'Calculated engine load',
    short: 'LOAD',
    unit: '%',
    bytes: 1,
    range: [0, 100],
    decode: (b) => (b[A] * 100) / 255,
  },
  {
    pid: 0x05,
    name: 'Engine coolant temperature',
    short: 'ECT',
    unit: '°C',
    bytes: 1,
    range: [-40, 215],
    decode: (b) => b[A] - 40,
  },
  {
    pid: 0x06,
    name: 'Short-term fuel trim (bank 1)',
    short: 'STFT1',
    unit: '%',
    bytes: 1,
    range: [-100, 99.2],
    decode: (b) => (b[A] - 128) * (100 / 128),
  },
  {
    pid: 0x07,
    name: 'Long-term fuel trim (bank 1)',
    short: 'LTFT1',
    unit: '%',
    bytes: 1,
    range: [-100, 99.2],
    decode: (b) => (b[A] - 128) * (100 / 128),
  },
  {
    pid: 0x08,
    name: 'Short-term fuel trim (bank 2)',
    short: 'STFT2',
    unit: '%',
    bytes: 1,
    range: [-100, 99.2],
    decode: (b) => (b[A] - 128) * (100 / 128),
  },
  {
    pid: 0x09,
    name: 'Long-term fuel trim (bank 2)',
    short: 'LTFT2',
    unit: '%',
    bytes: 1,
    range: [-100, 99.2],
    decode: (b) => (b[A] - 128) * (100 / 128),
  },
  {
    pid: 0x0a,
    name: 'Fuel rail pressure',
    short: 'FRP',
    unit: 'kPa',
    bytes: 1,
    range: [0, 765],
    decode: (b) => b[A] * 3,
  },
  {
    pid: 0x0b,
    name: 'Intake manifold absolute pressure',
    short: 'MAP',
    unit: 'kPa',
    bytes: 1,
    range: [0, 255],
    decode: (b) => b[A],
  },
  {
    pid: 0x0c,
    name: 'Engine RPM',
    short: 'RPM',
    unit: 'rpm',
    bytes: 2,
    range: [0, 16383.75],
    decode: (b) => ((b[A] << 8) | b[B]) / 4,
  },
  {
    pid: 0x0d,
    name: 'Vehicle speed',
    short: 'SPD',
    unit: 'km/h',
    bytes: 1,
    range: [0, 255],
    decode: (b) => b[A],
  },
  {
    pid: 0x0e,
    name: 'Timing advance',
    short: 'ADV',
    unit: '°',
    bytes: 1,
    range: [-64, 63.5],
    decode: (b) => b[A] / 2 - 64,
  },
  {
    pid: 0x0f,
    name: 'Intake air temperature',
    short: 'IAT',
    unit: '°C',
    bytes: 1,
    range: [-40, 215],
    decode: (b) => b[A] - 40,
  },
  {
    pid: 0x10,
    name: 'Mass air flow',
    short: 'MAF',
    unit: 'g/s',
    bytes: 2,
    range: [0, 655.35],
    decode: (b) => ((b[A] << 8) | b[B]) / 100,
  },
  {
    pid: 0x11,
    name: 'Throttle position',
    short: 'TP',
    unit: '%',
    bytes: 1,
    range: [0, 100],
    decode: (b) => (b[A] * 100) / 255,
  },
  {
    pid: 0x1f,
    name: 'Run time since engine start',
    short: 'RUN',
    unit: 's',
    bytes: 2,
    range: [0, 65535],
    decode: (b) => (b[A] << 8) | b[B],
  },
  {
    pid: 0x21,
    name: 'Distance with MIL on',
    short: 'DMIL',
    unit: 'km',
    bytes: 2,
    range: [0, 65535],
    decode: (b) => (b[A] << 8) | b[B],
  },
  {
    pid: 0x2f,
    name: 'Fuel tank level',
    short: 'FUEL',
    unit: '%',
    bytes: 1,
    range: [0, 100],
    decode: (b) => (b[A] * 100) / 255,
  },
  {
    pid: 0x33,
    name: 'Absolute barometric pressure',
    short: 'BARO',
    unit: 'kPa',
    bytes: 1,
    range: [0, 255],
    decode: (b) => b[A],
  },
  {
    pid: 0x42,
    name: 'Control module voltage',
    short: 'VBAT',
    unit: 'V',
    bytes: 2,
    range: [0, 65.535],
    decode: (b) => ((b[A] << 8) | b[B]) / 1000,
  },
  {
    pid: 0x43,
    name: 'Absolute load value',
    short: 'ALOAD',
    unit: '%',
    bytes: 2,
    range: [0, 25700],
    decode: (b) => (((b[A] << 8) | b[B]) * 100) / 255,
  },
  {
    pid: 0x44,
    name: 'Commanded equivalence ratio',
    short: 'LAM',
    unit: 'λ',
    bytes: 2,
    range: [0, 2],
    decode: (b) => (((b[A] << 8) | b[B]) * 2) / 65535,
  },
  {
    pid: 0x45,
    name: 'Relative throttle position',
    short: 'RTP',
    unit: '%',
    bytes: 1,
    range: [0, 100],
    decode: (b) => (b[A] * 100) / 255,
  },
  {
    pid: 0x46,
    name: 'Ambient air temperature',
    short: 'AAT',
    unit: '°C',
    bytes: 1,
    range: [-40, 215],
    decode: (b) => b[A] - 40,
  },
  {
    pid: 0x5c,
    name: 'Engine oil temperature',
    short: 'OIL',
    unit: '°C',
    bytes: 1,
    range: [-40, 215],
    decode: (b) => b[A] - 40,
  },
];

export const PID_BY_CODE = new Map(PIDS.map((p) => [p.pid, p] as const));

/** Mode 01 PID 00 / 20 / 40 / 60 return 32-bit supported-PID bitmaps. */
export function decodeSupportedBitmap(start: number, bytes: number[]): number[] {
  const out: number[] = [];
  if (bytes.length < 4) return out;
  for (let i = 0; i < 32; i++) {
    const byte = Math.floor(i / 8);
    const bit = 7 - (i % 8);
    if ((bytes[byte] >> bit) & 1) out.push(start + i + 1);
  }
  return out;
}

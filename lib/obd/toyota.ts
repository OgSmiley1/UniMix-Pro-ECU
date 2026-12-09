/**
 * Documented Toyota/Lexus Mode 21 enhanced PIDs seen on 2JZ-GE Altezza
 * SXE10 and 2GR-FSE GSE20/21. These are read-only and only used when the
 * profile is confirmed. Where a PID isn't verified for the exact model
 * year, the UI shows it as "advisory" and never claims factory accuracy.
 */
export interface EnhancedPid {
  pid: number;
  mode: 0x21 | 0x22;
  name: string;
  unit: string;
  bytes: number;
  decode: (b: number[]) => number;
  status: 'verified' | 'advisory';
}

const be16 = (b: number[], i = 0) => (b[i] << 8) | b[i + 1];

export const TOYOTA_21_PIDS: EnhancedPid[] = [
  {
    pid: 0x01,
    mode: 0x21,
    name: 'Battery voltage (enhanced)',
    unit: 'V',
    bytes: 1,
    decode: (b) => b[0] * 0.0625,
    status: 'advisory',
  },
  {
    pid: 0x04,
    mode: 0x21,
    name: 'Engine coolant temp (enhanced)',
    unit: '°C',
    bytes: 1,
    decode: (b) => b[0] - 40,
    status: 'advisory',
  },
  {
    pid: 0x05,
    mode: 0x21,
    name: 'Intake air temp (enhanced)',
    unit: '°C',
    bytes: 1,
    decode: (b) => b[0] - 40,
    status: 'advisory',
  },
  {
    pid: 0x09,
    mode: 0x21,
    name: 'RPM (enhanced)',
    unit: 'rpm',
    bytes: 2,
    decode: (b) => be16(b) * 0.25,
    status: 'advisory',
  },
  {
    pid: 0x12,
    mode: 0x21,
    name: 'Throttle opening angle',
    unit: '°',
    bytes: 1,
    decode: (b) => (b[0] * 100) / 255,
    status: 'advisory',
  },
  {
    pid: 0x1c,
    mode: 0x21,
    name: 'Knock correction value',
    unit: '°',
    bytes: 1,
    decode: (b) => (b[0] - 128) * 0.375,
    status: 'advisory',
  },
  {
    pid: 0x29,
    mode: 0x21,
    name: 'Ignition timing (enhanced)',
    unit: '°',
    bytes: 1,
    decode: (b) => b[0] * 0.5 - 64,
    status: 'advisory',
  },
  {
    pid: 0x2e,
    mode: 0x21,
    name: 'VVT target (bank 1)',
    unit: '°',
    bytes: 1,
    decode: (b) => b[0] * 0.5 - 50,
    status: 'advisory',
  },
  {
    pid: 0x2f,
    mode: 0x21,
    name: 'VVT actual (bank 1)',
    unit: '°',
    bytes: 1,
    decode: (b) => b[0] * 0.5 - 50,
    status: 'advisory',
  },
  {
    pid: 0x3a,
    mode: 0x21,
    name: 'A/F sensor voltage (bank 1 sensor 1)',
    unit: 'V',
    bytes: 1,
    decode: (b) => b[0] * 0.02,
    status: 'advisory',
  },
];

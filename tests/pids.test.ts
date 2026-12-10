import { describe, expect, it } from 'vitest';
import { PID_BY_CODE, decodeSupportedBitmap } from '../lib/obd/pids';

describe('J1979 PID decoders', () => {
  it('RPM: ((A<<8)+B)/4', () => {
    const def = PID_BY_CODE.get(0x0c)!;
    expect(def.decode([0x1a, 0xf8])).toBeCloseTo(((0x1a << 8) | 0xf8) / 4);
    expect(def.decode([0x0f, 0xa0])).toBeCloseTo(1000);
  });

  it('Vehicle speed: A km/h', () => {
    const def = PID_BY_CODE.get(0x0d)!;
    expect(def.decode([0x5a])).toBe(90);
  });

  it('Coolant: A - 40', () => {
    expect(PID_BY_CODE.get(0x05)!.decode([0x7b])).toBe(123 - 40);
  });

  it('Control module voltage: ((A<<8)+B)/1000', () => {
    const def = PID_BY_CODE.get(0x42)!;
    expect(def.decode([0x36, 0xb0])).toBeCloseTo(14.0, 1);
  });

  it('Timing advance: A/2 - 64', () => {
    expect(PID_BY_CODE.get(0x0e)!.decode([0xa0])).toBeCloseTo(160 / 2 - 64);
  });

  it('Throttle position: A * 100 / 255', () => {
    expect(PID_BY_CODE.get(0x11)!.decode([0xff])).toBeCloseTo(100);
    expect(PID_BY_CODE.get(0x11)!.decode([0x80])).toBeCloseTo((0x80 * 100) / 255);
  });
});

describe('Supported-PID bitmap', () => {
  it('decodes a typical ECM bitmap', () => {
    // Bytes BE 3F A8 13 → classic J1979 example.
    const pids = decodeSupportedBitmap(0x00, [0xbe, 0x3f, 0xa8, 0x13]);
    expect(pids).toContain(0x01); // monitor status always supported if any
    expect(pids).toContain(0x0c);
    expect(pids).toContain(0x0d);
  });
});

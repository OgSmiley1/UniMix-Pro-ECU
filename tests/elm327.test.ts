import { describe, expect, it } from 'vitest';
import { parseFrames } from '../lib/obd/elm327';

describe('ELM327 frame parser', () => {
  it('parses an 11-bit CAN Mode 01 PID 0C single frame', () => {
    const frames = parseFrames('7E8 04 41 0C 1A F8');
    expect(frames.length).toBe(1);
    expect(frames[0].ecu).toBe('7E8');
    expect(frames[0].service).toBe(0x41);
    expect(frames[0].pid).toBe(0x0c);
    expect(frames[0].data).toEqual([0x1a, 0xf8]);
  });

  it('reassembles a multi-frame VIN response', () => {
    // 1014 = first frame, length 0x014 = 20 bytes
    // 21 ... = consecutive frame 1
    // 22 ... = consecutive frame 2
    const raw = [
      '7E8 10 14 49 02 01 31 47 31',
      '7E8 21 4A 43 35 34 34 34 52',
      '7E8 22 37 32 35 32 33 36 37',
    ].join('\n');
    const frames = parseFrames(raw);
    expect(frames.length).toBe(1);
    expect(frames[0].service).toBe(0x49);
    expect(frames[0].pid).toBe(0x02);
    // Data after service + pid = 17 bytes after count byte
    const ascii = frames[0].data.slice(1).map((b) => String.fromCharCode(b)).join('');
    expect(ascii).toBe('1G1JC5444R7252367');
  });

  it('parses a 29-bit CAN response', () => {
    const frames = parseFrames('18DAF110 04 41 0D 5A 00');
    expect(frames[0].ecu).toBe('18DAF110');
    expect(frames[0].service).toBe(0x41);
    expect(frames[0].pid).toBe(0x0d);
    expect(frames[0].data[0]).toBe(0x5a);
  });

  it('handles a Mode 03 response with DTC count byte', () => {
    const frames = parseFrames('7E8 06 43 02 03 01 01 35');
    expect(frames[0].service).toBe(0x43);
    // After service, "02 03 01 01 35" → the parser keeps it as data (pid=0x02 since it reads byte[1])
    expect(frames[0].raw).toEqual([0x43, 0x02, 0x03, 0x01, 0x01, 0x35]);
  });
});

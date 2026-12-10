import { describe, expect, it } from 'vitest';
import { decodeDtc, decodeDtcList } from '../lib/obd/dtc';

describe('DTC decoder', () => {
  it('decodes P0301 correctly', () => {
    // Byte pattern: 0x03 0x01 → P0301 (P = 00 top bits, '03' = 0x0301)
    expect(decodeDtc(0x03, 0x01)).toBe('P0301');
  });

  it('decodes U0100 (lost comm with ECM)', () => {
    // U = top two bits '11' (0xC0); then 0x0100
    expect(decodeDtc(0xc1, 0x00)).toBe('U0100');
  });

  it('decodes B1100 and C1201', () => {
    expect(decodeDtc(0x91, 0x00)).toBe('B1100');
    expect(decodeDtc(0x52, 0x01)).toBe('C1201');
  });

  it('returns null for 0000 padding', () => {
    expect(decodeDtc(0x00, 0x00)).toBeNull();
  });

  it('decodes a Mode 03 CAN response with a count byte', () => {
    // Service 0x43 would be stripped before this call; feed bytes "count=2, P0301, P0135"
    const bytes = [0x02, 0x03, 0x01, 0x01, 0x35];
    const list = decodeDtcList(bytes, 'stored', '7E8');
    expect(list.map((d) => d.code)).toEqual(['P0301', 'P0135']);
    expect(list[0].ecu).toBe('7E8');
    expect(list[0].kind).toBe('stored');
  });

  it('ignores 0000 padding inside a list', () => {
    // count byte = 1, then one real DTC + 3 pads to fill an 8-byte CAN frame.
    const bytes = [0x01, 0x03, 0x01, 0x00, 0x00, 0x00, 0x00];
    const list = decodeDtcList(bytes, 'stored');
    expect(list.map((d) => d.code)).toEqual(['P0301']);
  });
});

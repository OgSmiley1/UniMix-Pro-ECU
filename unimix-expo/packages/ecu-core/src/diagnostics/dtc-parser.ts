import { DtcEntry, MilStatus, ReadinessMonitor } from '@unimix/shared-types';
import { parseHexBytes } from '../utils/hex';
import { describeDtc } from './dtc-descriptions';

/** CAN (ISO 15765) responses carry a leading "number of DTCs" byte; K-Line (ISO 9141/KWP) do not. */
export type DtcFraming = 'can' | 'kline' | 'auto';

export function decodeDtcWord(a: number, b: number): string {
  const letter = ['P', 'C', 'B', 'U'][(a >> 6) & 0x03];
  const digit = (a >> 4) & 0x03;
  const rest = ((a & 0x0f) << 8) | b;
  return `${letter}${digit}${rest.toString(16).toUpperCase().padStart(3, '0')}`;
}

function pairsOf(bytes: number[]): number[][] {
  const out: number[][] = [];
  for (let i = 0; i + 1 < bytes.length; i += 2) out.push([bytes[i], bytes[i + 1]]);
  return out;
}

const nonZero = (pairs: number[][]): number[][] => pairs.filter(([a, b]) => a !== 0 || b !== 0);

/** Pull the bytes after the positive-response mode byte out of ELM327 response lines. */
function collectPayloads(lines: string[], responseMode: number): number[][] {
  const framed = lines.filter((l) => /^[0-9A-F]:/i.test(l));
  if (framed.length > 0) {
    // ISO-TP multi-frame as printed by ELM327 with headers off: "00A", "0: 43 06 ...", "1: ..."
    const bytes = framed.flatMap((l) => parseHexBytes(l.replace(/^[0-9A-F]:/i, '')));
    return bytes[0] === responseMode ? [bytes.slice(1)] : [];
  }
  const payloads: number[][] = [];
  for (const line of lines) {
    const bytes = parseHexBytes(line);
    if (bytes[0] === responseMode) payloads.push(bytes.slice(1));
  }
  return payloads;
}

/**
 * Decode a Mode 03 (stored, 0x43) or Mode 07 (pending, 0x47) response.
 * `framing` should come from the active protocol when known; 'auto' falls back to a
 * consistency check on the count byte.
 */
export function parseDtcLines(lines: string[], responseMode: 0x43 | 0x47, framing: DtcFraming = 'auto'): DtcEntry[] {
  if (lines.some((l) => /NO DATA|^\?$|UNABLE|ERROR/i.test(l))) return [];
  const codes: string[] = [];
  for (const payload of collectPayloads(lines, responseMode)) {
    let body = payload;
    const withCount = (): number[][] => nonZero(pairsOf(payload.slice(1)));
    if (framing === 'can') {
      body = payload.slice(1);
    } else if (framing === 'auto' && payload.length > 0) {
      // Count byte is plausible only when it equals the number of non-zero pairs that follow.
      const looksCounted = payload[0] === withCount().length;
      body = looksCounted ? payload.slice(1) : payload;
    }
    for (const [a, b] of nonZero(pairsOf(body))) codes.push(decodeDtcWord(a, b));
  }
  return Array.from(new Set(codes)).map((code) => ({ code, description: describeDtc(code) }));
}

/** Mode 02 PID 02 response: 42 02 [frame] DTC_hi DTC_lo. Frame byte is optional in the wild. */
export function parseFreezeFrameDtc(lines: string[]): DtcEntry | undefined {
  for (const line of lines) {
    const bytes = parseHexBytes(line);
    if (bytes[0] !== 0x42 || bytes[1] !== 0x02) continue;
    const data = bytes.slice(2);
    const dtcBytes = data.length >= 3 ? data.slice(1, 3) : data.slice(0, 2);
    if (dtcBytes.length < 2 || (dtcBytes[0] === 0 && dtcBytes[1] === 0)) return undefined;
    const code = decodeDtcWord(dtcBytes[0], dtcBytes[1]);
    return { code, description: describeDtc(code) };
  }
  return undefined;
}

const CONTINUOUS = ['Misfire', 'Fuel system', 'Components'];
const SPARK = ['Catalyst', 'Heated catalyst', 'Evaporative system', 'Secondary air', 'A/C refrigerant', 'Oxygen sensor', 'Oxygen sensor heater', 'EGR / VVT system'];
const DIESEL = ['NMHC catalyst', 'NOx / SCR aftertreatment', 'Reserved', 'Boost pressure', 'Reserved', 'Exhaust gas sensor', 'PM filter', 'EGR / VVT system'];

/**
 * Mode 01 PID 01 = [A, B, C, D].
 * A: bit 7 = MIL, bits 0-6 = stored code count.
 * B: bits 0-2 continuous monitors supported, bits 4-6 = NOT complete; bit 3 = diesel.
 * C: non-continuous monitors supported; D: non-continuous NOT complete (1 = not complete).
 */
export function parseMilStatus(data: number[]): MilStatus | undefined {
  if (data.length < 1) return undefined;
  const status: MilStatus = { on: (data[0] & 0x80) !== 0, dtcCount: data[0] & 0x7f };
  if (data.length >= 4) {
    const [, b, c, d] = data;
    const monitors: ReadinessMonitor[] = [];
    CONTINUOUS.forEach((name, i) => {
      if ((b >> i) & 1) monitors.push({ name, supported: true, complete: ((b >> (4 + i)) & 1) === 0 });
    });
    const names = (b & 0x08) !== 0 ? DIESEL : SPARK;
    names.forEach((name, i) => {
      if (name !== 'Reserved' && (c >> i) & 1) monitors.push({ name, supported: true, complete: ((d >> i) & 1) === 0 });
    });
    status.readiness = monitors;
  }
  return status;
}

/** ATRV reply such as "12.4V" -> 12.4 */
export function parseVoltage(lines: string[]): number | undefined {
  for (const line of lines) {
    const m = /([0-9]+(?:\.[0-9]+)?)\s*V?/i.exec(line);
    if (m) return parseFloat(m[1]);
  }
  return undefined;
}

const NRC: Record<number, string> = {
  0x10: 'general reject',
  0x11: 'service not supported',
  0x12: 'sub-function / request not supported',
  0x13: 'wrong message length',
  0x14: 'response too long',
  0x21: 'busy, repeat request',
  0x22: 'conditions not correct',
  0x31: 'request out of range',
  0x33: 'security access denied',
  0x78: 'response pending',
  0x7e: 'not supported in this session',
  0x7f: 'service not supported in this session',
};

export interface NegativeResponse {
  service: number;
  code: number;
  meaning: string;
}

/** "7F 0A 11" -> service 0x0A refused: service not supported. These are NOT trouble codes. */
export function parseNegativeResponse(lines: string[]): NegativeResponse | undefined {
  for (const line of lines) {
    const b = parseHexBytes(line.replace(/^[0-9A-F]:/i, ''));
    if (b.length >= 3 && b[0] === 0x7f) {
      return { service: b[1], code: b[2], meaning: NRC[b[2]] ?? `negative response 0x${b[2].toString(16)}` };
    }
  }
  return undefined;
}

/** True when any line is a positive reply (first byte = request service + 0x40). */
export function isPositiveReply(lines: string[], service: number): boolean {
  return lines.some((l) => {
    const b = parseHexBytes(l.replace(/^[0-9A-F]:/i, ''));
    return b[0] === ((service + 0x40) & 0xff);
  });
}

function joinFrames(lines: string[]): number[] {
  const framed = lines.filter((l) => /^[0-9A-F]:/i.test(l));
  if (framed.length > 0) return framed.flatMap((l) => parseHexBytes(l.replace(/^[0-9A-F]:/i, '')));
  return lines.flatMap((l) => parseHexBytes(l));
}

const STATUS_BITS = ['test failed', 'failed this cycle', 'pending', 'confirmed', 'not completed since clear', 'failed since clear', 'not completed this cycle', 'warning light requested'];

function udsStatus(st: number): string {
  return STATUS_BITS.filter((_, i) => (st >> i) & 1).join(', ') || 'no status bits';
}

/** UDS 0x19 0x02 reply: 59 02 <mask> then [hi mid low status]*. Returns the 2-byte OBD-style code. */
export function parseUdsDtcs(lines: string[]): Array<DtcEntry & { status?: string }> {
  const b = joinFrames(lines);
  if (b[0] !== 0x59 || b[1] !== 0x02) return [];
  const out: Array<DtcEntry & { status?: string }> = [];
  for (let i = 3; i + 3 < b.length; i += 4) {
    if (b[i] === 0 && b[i + 1] === 0 && b[i + 2] === 0) continue;
    const code = decodeDtcWord(b[i], b[i + 1]);
    const ft = b[i + 2] ? `-${b[i + 2].toString(16).toUpperCase().padStart(2, '0')}` : '';
    out.push({ code: code + ft, description: describeDtc(code), status: udsStatus(b[i + 3]) });
  }
  return out;
}

/** KWP2000 0x18 reply: 58 <count> then [hi lo status]*. */
export function parseKwpDtcs(lines: string[]): Array<DtcEntry & { status?: string }> {
  const b = joinFrames(lines);
  if (b[0] !== 0x58) return [];
  const out: Array<DtcEntry & { status?: string }> = [];
  for (let i = 2; i + 2 < b.length; i += 3) {
    if (b[i] === 0 && b[i + 1] === 0) continue;
    const code = decodeDtcWord(b[i], b[i + 1]);
    out.push({ code, description: describeDtc(code), status: `status 0x${b[i + 2].toString(16).toUpperCase()}` });
  }
  return out;
}

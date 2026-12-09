import { Transport } from '../transport/types';
import { asciiEncode, bytesToHex, hexToBytes } from '../util/hex';
import { Emitter } from '../util/emitter';

export type Protocol =
  | 'auto'
  | 'ISO 9141-2'
  | 'ISO 14230-4 KWP (5-baud)'
  | 'ISO 14230-4 KWP (fast)'
  | 'ISO 15765-4 CAN 11/500'
  | 'ISO 15765-4 CAN 29/500'
  | 'ISO 15765-4 CAN 11/250'
  | 'ISO 15765-4 CAN 29/250'
  | 'SAE J1850 PWM'
  | 'SAE J1850 VPW'
  | 'unknown';

const PROTOCOL_BY_NUMBER: Record<string, Protocol> = {
  '0': 'auto',
  '1': 'SAE J1850 PWM',
  '2': 'SAE J1850 VPW',
  '3': 'ISO 9141-2',
  '4': 'ISO 14230-4 KWP (5-baud)',
  '5': 'ISO 14230-4 KWP (fast)',
  '6': 'ISO 15765-4 CAN 11/500',
  '7': 'ISO 15765-4 CAN 29/500',
  '8': 'ISO 15765-4 CAN 11/250',
  '9': 'ISO 15765-4 CAN 29/250',
};

export interface ElmFrame {
  /** Responding ECU address (e.g. '7E8', '18DAF110'), when present. */
  ecu?: string;
  /** Decoded data bytes after service/PID header stripped. */
  data: number[];
  /** Raw service byte (0x41 for +0x40 response to Mode 01, etc.). */
  service: number;
  /** PID or sub-function byte, when applicable. */
  pid?: number;
  /** Raw full response bytes including service/PID. */
  raw: number[];
}

export interface ElmResponse {
  cmd: string;
  text: string;
  frames: ElmFrame[];
  error?: string;
  elapsedMs: number;
}

interface PendingCmd {
  cmd: string;
  resolve: (r: ElmResponse) => void;
  reject: (e: Error) => void;
  started: number;
  timeoutMs: number;
  timer?: any;
}

const ELM_ERRORS = new Set([
  'NO DATA',
  'ERROR',
  'UNABLE TO CONNECT',
  'BUS INIT: ERROR',
  'BUS ERROR',
  'CAN ERROR',
  'DATA ERROR',
  'BUFFER FULL',
  'STOPPED',
  '?',
  'SEARCHING...',
]);

/**
 * ELM327 session wrapping a byte Transport with a strict serial command
 * queue, '>' prompt detection and multi-frame CAN reassembly.
 */
export class Elm327 {
  private pending: PendingCmd | null = null;
  private queue: PendingCmd[] = [];
  private buffer = '';
  private offData: (() => void) | null = null;
  private offState: (() => void) | null = null;
  private _protocol: Protocol = 'unknown';
  private _adapterId = '';
  private _voltage = 0;
  private emitter = new Emitter<{
    frame: ElmFrame;
    log: { dir: 'tx' | 'rx'; text: string; at: number };
    protocol: Protocol;
  }>();

  constructor(readonly transport: Transport) {}

  get protocol() {
    return this._protocol;
  }
  get adapterId() {
    return this._adapterId;
  }
  get voltage() {
    return this._voltage;
  }

  onFrame(cb: (f: ElmFrame) => void) {
    return this.emitter.on('frame', cb);
  }
  onLog(cb: (l: { dir: 'tx' | 'rx'; text: string; at: number }) => void) {
    return this.emitter.on('log', cb);
  }
  onProtocol(cb: (p: Protocol) => void) {
    return this.emitter.on('protocol', cb);
  }

  async open(): Promise<void> {
    this.offData = this.transport.onData((b) => this.onData(b));
    this.offState = this.transport.onState((s) => {
      if (s === 'disconnected' || s === 'error') this.failAll('Transport lost');
    });
    // Classic ELM327 initialization sequence.
    await this.send('ATZ', { timeoutMs: 3000 });
    await this.send('ATE0'); // echo off
    await this.send('ATL0'); // linefeeds off
    await this.send('ATS0'); // spaces off → compact hex
    await this.send('ATH1'); // headers on so we see responder addresses
    await this.send('ATSP0'); // auto protocol
    const id = await this.send('ATI').catch(() => null);
    if (id?.text) this._adapterId = id.text;
    const dpn = await this.send('ATDPN').catch(() => null);
    const digit = dpn?.text.replace(/^A/i, '').trim();
    if (digit && PROTOCOL_BY_NUMBER[digit]) {
      this._protocol = PROTOCOL_BY_NUMBER[digit];
      this.emitter.emit('protocol', this._protocol);
    }
    const rv = await this.send('ATRV').catch(() => null);
    if (rv?.text) {
      const v = parseFloat(rv.text.replace(/[^\d.]/g, ''));
      if (!Number.isNaN(v)) this._voltage = v;
    }
  }

  async close(): Promise<void> {
    this.offData?.();
    this.offState?.();
    this.offData = null;
    this.offState = null;
    this.failAll('Session closed');
  }

  /** Low-level: send a raw AT or OBD command string and wait for the response. */
  send(cmd: string, opts: { timeoutMs?: number } = {}): Promise<ElmResponse> {
    return new Promise((resolve, reject) => {
      const p: PendingCmd = {
        cmd,
        resolve,
        reject,
        started: 0,
        timeoutMs: opts.timeoutMs ?? 2500,
      };
      this.queue.push(p);
      this.pump();
    });
  }

  /** Convenience: Mode 01 PID read; e.g. pid(0x0c) → RPM response. */
  async pid(mode: number, pid?: number): Promise<ElmResponse> {
    const h = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');
    const cmd = pid === undefined ? h(mode) : `${h(mode)}${h(pid)}`;
    return this.send(cmd);
  }

  /** Set the request header (ATSH) so we address a specific ECU. */
  async setHeader(header: string): Promise<void> {
    await this.send(`ATSH${header.toUpperCase()}`);
  }

  async setProtocol(p: Protocol | 'auto'): Promise<void> {
    const entry = Object.entries(PROTOCOL_BY_NUMBER).find(([, v]) => v === p);
    const digit = entry ? entry[0] : '0';
    await this.send(`ATSP${digit}`);
    this._protocol = p === 'auto' ? 'auto' : (PROTOCOL_BY_NUMBER[digit] ?? 'unknown');
    this.emitter.emit('protocol', this._protocol);
  }

  private pump() {
    if (this.pending || this.queue.length === 0) return;
    const p = (this.pending = this.queue.shift()!);
    p.started = Date.now();
    const line = p.cmd.endsWith('\r') ? p.cmd : p.cmd + '\r';
    this.emitter.emit('log', { dir: 'tx', text: p.cmd, at: p.started });
    this.transport
      .write(asciiEncode(line))
      .catch((e) => this.fail(p, e?.message || 'write failed'));
    p.timer = setTimeout(
      () => this.fail(p, `Timeout after ${p.timeoutMs}ms: ${p.cmd}`),
      p.timeoutMs,
    );
  }

  private fail(p: PendingCmd, msg: string) {
    if (this.pending !== p) return;
    if (p.timer) clearTimeout(p.timer);
    this.pending = null;
    p.reject(new Error(msg));
    this.pump();
  }
  private failAll(msg: string) {
    const all = [this.pending, ...this.queue].filter(Boolean) as PendingCmd[];
    this.queue = [];
    this.pending = null;
    for (const p of all) {
      if (p.timer) clearTimeout(p.timer);
      p.reject(new Error(msg));
    }
  }

  private onData(chunk: Uint8Array) {
    const text = new TextDecoder('ascii').decode(chunk);
    this.buffer += text;
    // ELM terminates each reply with a '>' prompt.
    const idx = this.buffer.indexOf('>');
    if (idx < 0) return;
    const payload = this.buffer.slice(0, idx);
    this.buffer = this.buffer.slice(idx + 1);
    if (!this.pending) return;
    const p = this.pending;
    if (p.timer) clearTimeout(p.timer);
    const clean = payload.replace(/\r/g, '\n').replace(/\s+\n/g, '\n').trim();
    this.emitter.emit('log', { dir: 'rx', text: clean, at: Date.now() });
    const upper = clean.toUpperCase();
    for (const err of ELM_ERRORS) {
      if (upper.includes(err)) {
        this.pending = null;
        p.resolve({
          cmd: p.cmd,
          text: clean,
          frames: [],
          error: err,
          elapsedMs: Date.now() - p.started,
        });
        return this.pump();
      }
    }
    const frames = parseFrames(clean);
    for (const f of frames) this.emitter.emit('frame', f);
    this.pending = null;
    p.resolve({
      cmd: p.cmd,
      text: clean,
      frames,
      elapsedMs: Date.now() - p.started,
    });
    this.pump();
  }
}

/**
 * Parse raw ELM327 text (headers on, spaces off) into logical frames.
 * Handles 11-bit CAN addresses (3 nibbles) and 29-bit CAN addresses
 * (8 nibbles), plus ISO-TP single frames and multi-frame reassembly.
 */
export function parseFrames(text: string): ElmFrame[] {
  const lines = text
    .split(/\n/)
    .map((l) => l.replace(/\s+/g, '').trim())
    .filter(Boolean);
  const byEcu = new Map<string, { frames: { seq: number; data: number[] }[]; total?: number }>();

  for (const line of lines) {
    // Detect address length. 29-bit ISO 15765-4 responses use fixed
    // prefixes 18DA..F1 or 18DB..F1; everything else is 11-bit (3 hex
    // nibbles) unless it's a K-line response with no header at all.
    let ecu = '';
    let rest = line;
    if (/^(18DA|18DB|18E8)[0-9A-F]{4}/.test(line)) {
      ecu = line.slice(0, 8);
      rest = line.slice(8);
    } else if (/^[0-9A-F]{3}/.test(line) && line.length > 5) {
      ecu = line.slice(0, 3);
      rest = line.slice(3);
    } else {
      // No header (e.g. old K-line responses) — treat whole line as data.
      ecu = 'ANY';
      rest = line;
    }
    if (rest.length < 2 || rest.length % 2) continue;
    let bytes: number[];
    try {
      bytes = Array.from(hexToBytes(rest));
    } catch {
      continue;
    }
    // ISO-TP framing on CAN.
    const pci = bytes[0];
    const type = (pci & 0xf0) >> 4;
    const slot = byEcu.get(ecu) ?? { frames: [] as { seq: number; data: number[] }[] };
    if (type === 0) {
      // Single frame; low nibble = length.
      const len = pci & 0x0f;
      slot.frames.push({ seq: 0, data: bytes.slice(1, 1 + len) });
      slot.total = len;
    } else if (type === 1) {
      // First frame; 12-bit length across pci low nibble + byte 2.
      const total = ((pci & 0x0f) << 8) | bytes[1];
      slot.frames.push({ seq: 0, data: bytes.slice(2) });
      slot.total = total;
    } else if (type === 2) {
      // Consecutive frame; low nibble = sequence number.
      slot.frames.push({ seq: pci & 0x0f, data: bytes.slice(1) });
    } else {
      // Non-ISO-TP (K-line KWP etc) — take as-is.
      slot.frames.push({ seq: 0, data: bytes });
      slot.total = bytes.length;
    }
    byEcu.set(ecu, slot);
  }

  const out: ElmFrame[] = [];
  for (const [ecu, slot] of byEcu) {
    // Reassemble in sequence order.
    const ordered = slot.frames.sort((a, b) => a.seq - b.seq);
    const merged = ordered.flatMap((f) => f.data);
    const trimmed = slot.total != null ? merged.slice(0, slot.total) : merged;
    if (trimmed.length < 1) continue;
    const service = trimmed[0];
    const isNegative = service === 0x7f;
    const pid = !isNegative && trimmed.length > 1 ? trimmed[1] : undefined;
    out.push({
      ecu: ecu === 'ANY' ? undefined : ecu,
      service,
      pid,
      data: isNegative ? trimmed.slice(1) : trimmed.slice(2),
      raw: trimmed,
    });
  }
  return out;
}

export function describeFrame(f: ElmFrame): string {
  const header = f.ecu ? `[${f.ecu}] ` : '';
  const body = bytesToHex(f.raw);
  return `${header}${body}`;
}

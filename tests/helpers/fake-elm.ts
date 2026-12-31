import { Transport, TransportState } from '../../lib/transport/types';

/**
 * Scripted ELM327 for tests. Every command gets the reply the handler
 * returns (without the trailing prompt), or null for no answer at all
 * (simulates a dead link: the adapter never sends '>').
 */
export type Handler = (cmd: string, ctx: FakeElm) => string | null;

export class FakeElm implements Transport {
  readonly kind = 'demo' as const;
  private dataCbs = new Set<(c: Uint8Array) => void>();
  private stateCbs = new Set<(s: TransportState, e?: Error) => void>();
  private _state: TransportState = 'idle';
  header = '7DF';
  /** Receive filter (ATCRA) and extended address (ATCEA) currently set. */
  rx = '';
  sub = '';
  sent: string[] = [];
  connects = 0;
  /** When true, connect() rejects (adapter switched off / out of range). */
  refuseConnect = false;

  constructor(public handler: Handler) {}

  info() {
    return { kind: 'demo' as const, label: 'fake' };
  }
  state() {
    return this._state;
  }
  async connect() {
    if (this.refuseConnect) {
      this.setState('error');
      throw new Error('adapter unreachable');
    }
    this.connects++;
    this.header = '7DF';
    this.setState('connected');
  }
  async disconnect() {
    this.setState('disconnected');
  }
  /** Simulate the Bluetooth link dropping. */
  drop() {
    this.setState('disconnected');
  }
  async write(bytes: Uint8Array) {
    const cmd = new TextDecoder().decode(bytes).replace(/\r/g, '').trim().toUpperCase();
    this.sent.push(cmd);
    if (cmd.startsWith('ATSH')) this.header = cmd.slice(4);
    if (cmd.startsWith('ATCRA')) this.rx = cmd.slice(5);
    if (cmd === 'ATAR') this.rx = '';
    if (cmd.startsWith('ATCEA')) this.sub = cmd.slice(5);
    const reply = this.handler(cmd, this);
    if (cmd === '') return;
    if (reply === null) return;
    queueMicrotask(() => {
      const out = new TextEncoder().encode(`${reply}\r\r>`);
      for (const cb of this.dataCbs) cb(out);
    });
  }
  /** Raw bytes from the adapter at any moment (a late reply). */
  push(text: string) {
    for (const cb of this.dataCbs) cb(new TextEncoder().encode(text));
  }
  onData(cb: (c: Uint8Array) => void) {
    this.dataCbs.add(cb);
    return () => this.dataCbs.delete(cb);
  }
  onState(cb: (s: TransportState, e?: Error) => void) {
    this.stateCbs.add(cb);
    return () => this.stateCbs.delete(cb);
  }
  private setState(s: TransportState) {
    this._state = s;
    for (const cb of this.stateCbs) cb(s);
  }
}

/** Payload bytes to CAN lines with headers on and spaces off, multi-frame when needed. */
export function canLines(rx: string, payload: string, sub = ''): string {
  const n = payload.length / 2;
  const room = sub ? 6 : 7;
  const hex = (v: number, w: number) => v.toString(16).toUpperCase().padStart(w, '0');
  if (n <= room) return `${rx}${sub}${hex(n, 2)}${payload}`;
  const lines = [`${rx}${sub}1${hex(n, 3)}${payload.slice(0, (room - 1) * 2)}`];
  let rest = payload.slice((room - 1) * 2);
  for (let i = 1; rest; i++) {
    lines.push(`${rx}${sub}2${hex(i & 15, 1)}${rest.slice(0, room * 2).padEnd(room * 2, '0')}`);
    rest = rest.slice(room * 2);
  }
  return lines.join('\r');
}

/**
 * Add body, brake, airbag... modules to a car. Keys are "7B0" or "750:40".
 * They answer only when the header, receive filter and sub-address are all right.
 */
export function withModules(car: Handler, modules: Record<string, (cmd: string) => string | null>): Handler {
  return (cmd, f) => {
    if (cmd.startsWith('AT')) return car(cmd, f);
    const m = modules[f.sub ? `${f.header}:${f.sub}` : f.header];
    const isObd = /^7E[0-7]$/.test(f.header);
    if (m) {
      const rx = (parseInt(f.header, 16) + 8).toString(16).toUpperCase();
      if (!isObd && f.rx !== rx) return 'NO DATA';
      const reply = m(cmd);
      if (reply !== null) return canLines(rx, reply, f.sub);
      if (!isObd) return 'NO DATA';
    }
    return f.header === '7DF' || f.header === '7E0' ? car(cmd, f) : 'NO DATA';
  };
}

/**
 * Replies recorded from the user's 2008 Lexus IS 300 (3GR-FE, CAN 11/500)
 * with an ELM327 clone. The engine (7E8) and the gearbox (7E9) both answer
 * functional 7DF requests. Live values are fixed, plausible warm-idle bytes.
 */
export function lexusIs300(opts: { freezeFrame?: boolean } = {}): Handler {
  const live: Record<string, string> = {
    '04': '3D', // load 23.9 %
    '05': '7E', // coolant 86 °C
    '06': '88', // STFT1 +6.3 %
    '07': '7F', // LTFT1 -0.8 %
    '08': '84', // STFT2 +3.1 %
    '09': '80', // LTFT2 0 %
    '0C': '0C80', // 800 rpm
    '0D': '00',
    '0E': '8C', // 6° timing
    '0F': '6B', // IAT 67 °C
    '10': '0190', // MAF 4.00 g/s
    '11': '28',
    '13': '33',
    '15': '5A80',
    '19': '5A80',
    '1C': '01',
    '1F': '0100',
  };
  return (cmd, f) => {
    if (cmd === 'ATZ') return 'ELM327 v1.5';
    if (cmd === 'ATI') return 'ELM327 v1.5';
    if (cmd === 'ATRV') return '13.1V';
    if (cmd === 'ATDPN') return 'A6';
    if (cmd.startsWith('AT')) return 'OK';
    const engineOnly = f.header === '7E0';
    const m = /^01([0-9A-F]{2})(1)?$/.exec(cmd);
    if (m) {
      const pid = m[1];
      if (pid === '00') {
        const eng = '7E8064100BF9FA893';
        return engineOnly ? eng : `${eng}\r7E9064100981880 13`.replace(' ', '');
      }
      if (pid === '20') return '7E80641200000000 0'.replace(' ', '');
      const v = live[pid];
      if (!v) return 'NO DATA';
      const len = (2 + v.length / 2).toString(16).toUpperCase().padStart(2, '0');
      return `7E8${len}41${pid}${v}`;
    }
    if (cmd === '03') return '7E80243 00'.replace(' ', '') + (engineOnly ? '' : '\r7E9024300');
    if (cmd === '07') return '7E8024700';
    if (cmd === '0A') return '7E8037F0A11';
    if (cmd === '0902' || cmd === '0904') return 'NO DATA';
    if (cmd === '020200') {
      if (!opts.freezeFrame) return '7E8037F0212';
      return '7E806420200 0171'.replace(' ', ''); // P0171 stored
    }
    const ff = /^02([0-9A-F]{2})00$/.exec(cmd);
    if (ff && opts.freezeFrame) {
      const v = { '04': '80', '05': '82', '06': 'A0', '0C': '1F40', '0D': '50' }[ff[1]];
      if (!v) return 'NO DATA';
      const len = (3 + v.length / 2).toString(16).toUpperCase().padStart(2, '0');
      return `7E8${len}42${ff[1]}00${v}`;
    }
    return 'NO DATA';
  };
}

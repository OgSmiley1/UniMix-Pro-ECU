import { DiscoveredDevice, Transport } from '@unimix/shared-types';
import { OBD2_PIDS, PID_BY_NUMBER } from '../../adapters/obd2/pid-definitions';
import { toHex2 } from '../../utils/hex';

export interface SimulatorOptions {
  /** Fictional VIN reported on Mode 09. Defaults to a Toyota-prefixed test VIN. */
  vin?: string;
  /** Pretend the ECU has these stored trouble codes, e.g. ['P0301']. */
  dtcs?: string[];
  /** Pending (Mode 07) codes. */
  pendingDtcs?: string[];
  /** Bus type. 'can' pads replies to 8 bytes with a leading count byte, like real CAN ECUs. */
  bus?: 'can' | 'kline';
  /** Pretend this much time passed; battery voltage reported by ATRV. */
  voltage?: number;
  /** Simulate a forced-induction car so boost is visible. */
  turbo?: boolean;
  /** Force specific live values (e.g. { longFuelTrimPct: 18, coolantC: 112 }) to test the analysis. */
  overrides?: Record<string, number>;
  /** Some emissions self-tests have not run yet (as after a code clear). */
  readinessIncomplete?: boolean;
  /** Engine is off (rpm 0, speed 0). */
  engineOff?: boolean;
  /** Gearbox computer (7E1) stored codes; when set, 7E1 answers. */
  tcmDtcs?: string[];
  /** Extra modules for the deep scan, keyed by request ID (e.g. "7B0"). */
  modules?: Record<string, { protocol: 'uds' | 'kwp'; dtcs: string[] }>;
  /** Reply without spaces, as a real ELM327 does after ATS0. */
  compact?: boolean;
  /**
   * Model real adapter timing: without a reply count the adapter waits its full timeout for
   * more computers to answer; with "expect 1 reply" on a physical address it returns at once.
   */
  timing?: { timeoutMs: number; replyMs: number };
  /** Old clone that rejects the reply-count suffix with "?". */
  noReplyCount?: boolean;
}

const SIM_DEVICE_ID = 'sim-elm327';

/** A virtual ELM327 + vehicle used for development, demos and CI. No hardware needed. */
export class SimulatedELM327Transport implements Transport {
  readonly kind = 'simulator' as const;
  private connected = false;
  private listeners = new Set<(chunk: string) => void>();
  private inbox = '';
  private readonly vin: string;
  private dtcs: string[];
  private pending: string[];
  private readonly bus: 'can' | 'kline';
  private readonly voltage: number;
  /** Number of Mode 04 requests the simulated ECU has received (for tests). */
  clearCount = 0;
  private readonly turbo: boolean;
  private readonly overrides: Record<string, number>;
  private readonly readinessIncomplete: boolean;
  private readonly engineOff: boolean;
  private readonly tcmDtcs: string[] | undefined;
  private readonly modules: NonNullable<SimulatorOptions['modules']>;
  private readonly compact: boolean;
  private readonly timing: SimulatorOptions['timing'];
  private readonly noReplyCount: boolean;
  private header = '7DF';
  private readonly startedAt = Date.now();
  private readonly supported = new Set<number>([0x01, ...OBD2_PIDS.map((p) => p.pid)]);

  constructor(options: SimulatorOptions = {}) {
    this.vin = options.vin ?? 'JT2JA82J5M0123456';
    this.dtcs = [...(options.dtcs ?? [])];
    this.pending = [...(options.pendingDtcs ?? [])];
    this.bus = options.bus ?? 'can';
    this.voltage = options.voltage ?? 12.6;
    this.turbo = options.turbo ?? true;
    this.overrides = options.overrides ?? {};
    this.readinessIncomplete = options.readinessIncomplete ?? false;
    this.engineOff = options.engineOff ?? false;
    this.tcmDtcs = options.tcmDtcs;
    this.modules = options.modules ?? {};
    this.compact = options.compact ?? false;
    this.timing = options.timing;
    this.noReplyCount = options.noReplyCount ?? false;
  }

  async discover(): Promise<DiscoveredDevice[]> {
    return [{ id: SIM_DEVICE_ID, name: 'Simulated ELM327', transport: 'simulator' }];
  }

  async connect(): Promise<void> {
    this.connected = true;
  }

  async disconnect(): Promise<void> {
    this.connected = false;
  }

  isConnected(): boolean {
    return this.connected;
  }

  async write(data: string): Promise<void> {
    this.inbox += data;
    let idx: number;
    while ((idx = this.inbox.indexOf('\r')) >= 0) {
      const cmd = this.inbox.slice(0, idx).trim().toUpperCase().replace(/\s+/g, '');
      this.inbox = this.inbox.slice(idx + 1);
      if (cmd.length === 0) continue;
      let reply = this.respond(cmd);
      if (this.compact && !cmd.startsWith('AT')) reply = reply.replace(/(^|\r)([0-9A-F]):\s*/g, '$1$2:').replace(/ /g, '');
      const quick = /^01[0-9A-F]{2}1$/.test(cmd) && this.header !== '7DF' && !this.noReplyCount;
      // A multi-PID request costs one timeout wait, like a single request.
      const delay = this.timing && !cmd.startsWith('AT') ? (quick ? this.timing.replyMs : this.timing.timeoutMs) : 0;
      if (delay > 0) setTimeout(() => this.emit(`${reply}\r\r>`), delay);
      else setImmediate(() => this.emit(`${reply}\r\r>`));
    }
  }

  onData(listener: (chunk: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(text: string): void {
    this.listeners.forEach((l) => l(text));
  }

  private respond(cmd: string): string {
    if (cmd === 'ATZ' || cmd === 'ATI') return 'ELM327 v1.5';
    if (cmd === 'ATDP') return this.bus === 'can' ? 'AUTO, ISO 15765-4 (CAN 11/500)' : 'AUTO, ISO 9141-2';
    if (cmd === 'ATRV') return `${this.voltage.toFixed(1)}V`;
    if (cmd.startsWith('ATSH')) {
      this.header = cmd.slice(4);
      return 'OK';
    }
    if (cmd.startsWith('AT')) return 'OK';
    // Physical addressing: only the addressed computer answers.
    if (this.header !== '7DF' && this.header !== '7E0') return this.respondOther(cmd);
    if (cmd === '03') return this.dtcResponse(0x43, this.dtcs);
    if (cmd === '07') return this.dtcResponse(0x47, this.pending);
    if (cmd === '04') {
      this.clearCount += 1;
      this.dtcs = [];
      this.pending = [];
      return '44';
    }
    if (cmd === '020200') return this.freezeFrameResponse();
    const ff = /^02([0-9A-F]{2})00$/.exec(cmd);
    if (ff) return this.freezeFramePidResponse(parseInt(ff[1], 16));
    if (cmd === '0902') return this.vinResponse();
    const multi = /^01((?:[0-9A-F]{2}){2,6})$/.exec(cmd);
    if (multi) {
      const pids = multi[1].match(/../g)!.map((h) => parseInt(h, 16));
      const bytes: number[] = [0x41];
      for (const pid of pids) {
        const r = this.pidResponse(pid);
        if (r === 'NO DATA') continue;
        const b = r.split(' ').map((h) => parseInt(h, 16));
        bytes.push(...b.slice(1));
      }
      if (bytes.length === 1) return 'NO DATA';
      if (this.bus !== 'can' || bytes.length <= 7) return bytes.map(toHex2).join(' ');
      const lines = [bytes.length.toString(16).toUpperCase().padStart(3, '0')];
      for (let off = 0, f = 0; off < bytes.length; f++) {
        const size = f === 0 ? 6 : 7;
        const chunk = bytes.slice(off, off + size);
        while (chunk.length < size) chunk.push(0);
        lines.push(`${f % 16}: ${chunk.map(toHex2).join(' ')}`);
        off += size;
      }
      return lines.join('\r');
    }
    const m = /^01([0-9A-F]{2})([1-9A-F])?$/.exec(cmd);
    if (m && m[2] && this.noReplyCount) return '?';
    if (m) return this.pidResponse(parseInt(m[1], 16));
    return '?';
  }

  /** Replies from computers other than the engine (gearbox, body modules). */
  private respondOther(cmd: string): string {
    if (this.header === '7E1' && this.tcmDtcs) {
      if (cmd === '03') return this.dtcResponse(0x43, this.tcmDtcs);
      if (cmd === '07') return this.dtcResponse(0x47, []);
      return 'NO DATA';
    }
    const mod = this.modules[this.header];
    if (!mod) return 'NO DATA';
    if (cmd === '3E00') return '7E 00';
    const pairs = mod.dtcs.map((c) => this.encodeDtc(c));
    if (cmd === '1902FF') {
      if (mod.protocol !== 'uds') return '7F 19 11';
      return ['59', '02', 'FF', ...pairs.flatMap(([a, b]) => [toHex2(a), toHex2(b), '00', '09'])].join(' ');
    }
    if (cmd === '1800FF00') {
      if (mod.protocol !== 'kwp') return '7F 18 11';
      return ['58', toHex2(pairs.length), ...pairs.flatMap(([a, b]) => [toHex2(a), toHex2(b), 'E0'])].join(' ');
    }
    if (cmd === '22F190' || cmd === '1A90') return '7F ' + cmd.slice(0, 2) + ' 31';
    return '7F ' + cmd.slice(0, 2) + ' 11';
  }

  private pidResponse(pid: number): string {
    if (pid === 0x01) {
      const count = Math.min(0x7f, this.dtcs.length);
      // B=0x07: 3 continuous monitors supported; D=0x25: catalyst, evap, O2 not yet complete.
      const d = this.readinessIncomplete ? 0x25 : 0x00;
      const b = this.readinessIncomplete ? 0x77 : 0x07;
      return `41 01 ${toHex2((this.dtcs.length > 0 ? 0x80 : 0) | count)} ${toHex2(b)} E5 ${toHex2(d)}`;
    }
    if (pid % 0x20 === 0) {
      // Support bitmask for PIDs pid+1 .. pid+0x20
      const bytes = [0, 0, 0, 0];
      let anyHigher = false;
      for (let i = 1; i <= 32; i++) {
        const target = pid + i;
        if (i < 32 && this.supported.has(target)) bytes[Math.floor((i - 1) / 8)] |= 1 << (7 - ((i - 1) % 8));
      }
      for (const p of this.supported) if (p > pid + 0x20) anyHigher = true;
      if (anyHigher) bytes[3] |= 0x01;
      return `41 ${toHex2(pid)} ${bytes.map(toHex2).join(' ')}`;
    }
    const def = PID_BY_NUMBER.get(pid);
    if (!def || !this.supported.has(pid)) return 'NO DATA';
    const value = this.value(def.key);
    return `41 ${toHex2(pid)} ${def.encode(value).map(toHex2).join(' ')}`;
  }

  /** Mode 02 reply: values "frozen" when the first stored fault was set (fixed, not live). */
  private freezeFramePidResponse(pid: number): string {
    if (this.dtcs.length === 0) return 'NO DATA';
    const def = PID_BY_NUMBER.get(pid);
    if (!def) return 'NO DATA';
    const frozen: Record<string, number> = {
      rpm: 3150,
      speedKph: 92,
      throttlePct: 48,
      coolantC: 86,
      intakeAirC: 38,
      mapKpa: 78,
      engineLoadPct: 71,
      shortFuelTrimPct: 3.1,
      longFuelTrimPct: 4.7,
    };
    if (!(def.key in frozen)) return 'NO DATA';
    const v = this.overrides[`ff.${def.key}`] ?? frozen[def.key];
    return `42 ${toHex2(pid)} 00 ${def.encode(v).map(toHex2).join(' ')}`;
  }

  /** Smoothly varying fake driving data. */
  private value(key: string): number {
    if (key in this.overrides) return this.overrides[key];
    const t = (Date.now() - this.startedAt) / 1000;
    const throttle = Math.max(0, 22 + 40 * Math.sin(t / 3) + 8 * Math.sin(t * 1.7));
    const rpm = 850 + throttle * 55;
    const boost = this.turbo ? Math.max(0, (throttle - 35) * 0.28) : 0; // psi
    if (this.engineOff && (key === 'rpm' || key === 'speedKph' || key === 'throttlePct' || key === 'mafGs')) return 0;
    switch (key) {
      case 'rpm':
        return rpm;
      case 'speedKph':
        return Math.max(0, throttle * 2.1);
      case 'throttlePct':
        return Math.min(100, throttle);
      case 'coolantC':
        return 88 + 2 * Math.sin(t / 20);
      case 'intakeAirC':
        return 34 + 3 * Math.sin(t / 15);
      case 'mafGs':
        return 4 + throttle * 1.9;
      case 'mapKpa':
        return 34 + throttle * 0.9 + boost / 0.145038;
      case 'baroKpa':
        return 101;
      case 'timingAdvanceDeg':
        return 12 + throttle * 0.15 - boost * 0.5;
      case 'afr':
        return boost > 1 ? 11.8 : 14.6 + 0.2 * Math.sin(t * 2);
      case 'afrB2':
        return boost > 1 ? 11.9 : 14.7 + 0.2 * Math.cos(t * 2);
      case 'shortFuelTrimB2Pct':
        return 1.2 * Math.cos(t / 2);
      case 'longFuelTrimB2Pct':
        return 1.6;
      case 'o2B1S2V':
      case 'o2B2S2V':
        return 0.65 + 0.05 * Math.sin(t / 3);
      case 'fuelLevelPct':
        return 62;
      case 'catTempB1C':
      case 'catTempB2C':
        return 480 + throttle * 3;
      case 'absLoadPct':
        return 20 + throttle * 0.6;
      case 'commandedAfr':
        return throttle > 70 ? 12.6 : 14.7;
      case 'relThrottlePct':
      case 'pedalPct':
      case 'commandedThrottlePct':
        return throttle;
      case 'ambientC':
        return 27;
      case 'oilTempC':
        return 98;
      case 'fuelRateLph':
        return 0.8 + throttle * 0.15;
      case 'engineLoadPct':
        return Math.min(100, 18 + throttle * 0.8);
      case 'shortFuelTrimPct':
        return 1.5 * Math.sin(t / 2);
      case 'longFuelTrimPct':
        return 2.3;
      case 'batteryV':
        return this.engineOff ? this.voltage : 13.9 + 0.1 * Math.sin(t / 7);
      case 'runTimeSec':
        return this.engineOff ? 0 : 600 + t;
      case 'milDistanceKm':
        return this.dtcs.length > 0 ? 38 : 0;
      case 'distanceSinceClearKm':
        return this.readinessIncomplete ? 12 : 4210;
      default:
        return 0;
    }
  }

  private vinResponse(): string {
    const payload = [0x49, 0x02, 0x01, ...Array.from(this.vin).map((c) => c.charCodeAt(0))];
    const len = payload.length.toString(16).toUpperCase().padStart(3, '0');
    const lines = [len];
    let offset = 0;
    let frame = 0;
    while (offset < payload.length) {
      const size = frame === 0 ? 6 : 7;
      lines.push(`${frame}: ${payload.slice(offset, offset + size).map(toHex2).join(' ')}`);
      offset += size;
      frame += 1;
    }
    return lines.join('\r');
  }

  private encodeDtc(code: string): [number, number] {
    const letterIdx = ['P', 'C', 'B', 'U'].indexOf(code[0]);
    const digit = parseInt(code[1], 10);
    const rest = parseInt(code.slice(2), 16);
    return [((letterIdx & 3) << 6) | ((digit & 3) << 4) | ((rest >> 8) & 0x0f), rest & 0xff];
  }

  /**
   * Mode 03/07 reply. CAN: `4x <count> <pairs...>` padded with 00 to 7 bytes, or an ISO-TP
   * multi-frame ("00A" header + "0:"/"1:" lines) when it does not fit. K-Line: no count
   * byte, three code slots per line, padded with 00. Matches what real ECUs send, which is
   * what the old "odd length means count byte" heuristic got wrong.
   */
  private dtcResponse(mode: 0x43 | 0x47, codes: string[]): string {
    const pairs = codes.flatMap((c) => this.encodeDtc(c));
    if (this.bus === 'kline') {
      if (pairs.length === 0) return `${toHex2(mode)} 00 00 00 00 00 00`;
      const lines: string[] = [];
      for (let i = 0; i < pairs.length; i += 6) {
        const slot = pairs.slice(i, i + 6);
        while (slot.length < 6) slot.push(0);
        lines.push([mode, ...slot].map(toHex2).join(' '));
      }
      return lines.join('\r');
    }
    const payload = [mode, codes.length, ...pairs];
    if (payload.length <= 7) {
      while (payload.length < 7) payload.push(0);
      return payload.map(toHex2).join(' ');
    }
    const lines = [payload.length.toString(16).toUpperCase().padStart(3, '0')];
    let offset = 0;
    let frame = 0;
    while (offset < payload.length) {
      const size = frame === 0 ? 6 : 7;
      const chunk = payload.slice(offset, offset + size);
      while (chunk.length < size) chunk.push(0);
      lines.push(`${frame % 16}: ${chunk.map(toHex2).join(' ')}`);
      offset += size;
      frame += 1;
    }
    return lines.join('\r');
  }

  private freezeFrameResponse(): string {
    if (this.dtcs.length === 0) return this.bus === 'can' ? '42 02 00 00 00 00 00' : '42 02 00 00 00';
    const [a, b] = this.encodeDtc(this.dtcs[0]);
    return this.bus === 'can' ? `42 02 00 ${toHex2(a)} ${toHex2(b)} 00 00` : `42 02 00 ${toHex2(a)} ${toHex2(b)}`;
  }
}

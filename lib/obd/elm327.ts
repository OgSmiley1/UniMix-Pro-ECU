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

export const PROTOCOL_BY_NUMBER: Record<string, Protocol> = {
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
  /** What really goes to the adapter, when it differs from `cmd`. */
  wire?: string;
  resolve: (r: ElmResponse) => void;
  reject: (e: Error) => void;
  started: number;
  timeoutMs: number;
  timer?: any;
}

/** Progress chatter the adapter prints before the real answer. Never an error. */
const NOISE = /SEARCHING\.*|BUS INIT: ?\.*(?:OK)?(?!\.*ERROR)/g;
const ERROR_LINE =
  /^(NO DATA|UNABLE TO CONNECT|BUS INIT: ?\.*ERROR|BUS ERROR|BUS BUSY|CAN ERROR|FB ERROR|DATA ERROR|BUFFER FULL|STOPPED|LV RESET|ACT ALERT|ERR\d+|ERROR|\?)/;

/** Trouble on the line rather than an answer: asking once more often works. */
export const TRANSIENT = /^(BUS BUSY|BUS ERROR|CAN ERROR|FB ERROR|DATA ERROR|STOPPED|LV RESET)/;

/** Split a reply into data lines and the adapter error, if any. */
export function splitReply(text: string): { lines: string[]; error?: string } {
  let error: string | undefined;
  const lines: string[] = [];
  for (const raw of text.toUpperCase().split(/[\r\n]+/)) {
    let line = raw.trim();
    if (!/BUS INIT.*ERROR/.test(line)) line = line.replace(NOISE, '').trim();
    if (!line) continue;
    const m = ERROR_LINE.exec(line);
    if (m) error ??= m[1].replace(/\.+/g, '').replace(/: ?ERROR/, ': ERROR');
    else if (/<(DATA|RX) ERROR/.test(line)) error ??= 'DATA ERROR';
    else lines.push(line);
  }
  return { lines, error };
}

/** One module on the CAN bus: request id, reply id and, for 750-style modules, a sub-address. */
export interface CanTarget {
  tx: string;
  rx: string;
  sub?: string;
}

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
  private _header = '7DF';
  /** Append "1" to Mode 01 requests: the adapter returns as soon as one ECU answers. */
  private oneReply = false;
  /** Set while the adapter still owes us a prompt from a timed-out command. */
  private resync: ReturnType<typeof setTimeout> | null = null;
  /** First payload byte on sub-addressed modules (body, gateway, tyre pressure). */
  private subAddress: number | null = null;
  /** Build sub-addressed frames by hand, for adapters without the ATCEA command. */
  private rawSub: string | null = null;
  /** Adaptive timing mode and reply timeout (x 4 ms, hex) the adapter is using. */
  private timing = { at: '1', st: '32' };
  private lastGoodProtocol: string | null = null;
  private emitter = new Emitter<{
    frame: ElmFrame;
    log: { dir: 'tx' | 'rx'; text: string; at: number };
    protocol: Protocol;
    lost: string;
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
  /** Fires when the transport reports the link dropped. */
  onLost(cb: (reason: string) => void) {
    return this.emitter.on('lost', cb);
  }

  /** Request header currently in use ("7DF" = all computers, "7E0" = engine). */
  get currentHeader() {
    return this._header;
  }

  /** True when the engine-only + one-reply fast path is active. */
  get fastPath() {
    return this._header === '7E0' && this.oneReply;
  }

  /**
   * Fast live polling. On functional address 7DF every computer that knows a
   * PID answers, so the adapter waits out its whole timeout after each
   * request (on a Lexus the gearbox answers too: ~0.2 s per PID). Talking to
   * the engine only (7E0) and appending "1" ("expect one reply") lets the
   * adapter return immediately. Each step is tested and dropped if this
   * adapter or car does not support it.
   */
  async enableFastPath(): Promise<{ engineOnly: boolean; oneReply: boolean }> {
    if (!/CAN 11/.test(this._protocol) && this._protocol !== 'auto') {
      return { engineOnly: false, oneReply: false };
    }
    await this.setTiming('2', '32');
    const okFrom7E8 = (r: ElmResponse | null) =>
      !!r && !r.error && r.frames.some((f) => f.service === 0x41 && f.pid === 0x00 && (!f.ecu || f.ecu === '7E8'));
    await this.setHeader('7E0').catch(() => null);
    const engineOnly = okFrom7E8(await this.pid(0x01, 0x00).catch(() => null));
    if (!engineOnly) {
      await this.setHeader('7DF').catch(() => null);
      return { engineOnly: false, oneReply: false };
    }
    this.oneReply = true;
    const oneReply = okFrom7E8(await this.pid(0x01, 0x00).catch(() => null));
    if (!oneReply) this.oneReply = false;
    return { engineOnly, oneReply };
  }

  /** `probe`: only find out whether this is an adapter, without waiting long. */
  async open(probe = false): Promise<void> {
    this.offData = this.transport.onData((b) => this.onData(b));
    this.offState = this.transport.onState((s) => {
      if (s === 'disconnected' || s === 'error') {
        this.failAll('Transport lost');
        this.emitter.emit('lost', s);
      }
    });
    // Classic ELM327 initialization sequence.
    this._header = '7DF';
    this.oneReply = false;
    this.rawSub = null;
    this.subAddress = null;
    // A clone often misses the first command, or never answers a full reset.
    let awake = false;
    for (const cmd of probe ? ['ATI', 'ATZ'] : ['ATZ', 'ATWS', 'ATI']) {
      if ((awake = await this.send(cmd, { timeoutMs: 3000 }).then(() => true, () => false))) break;
    }
    if (!awake) throw new Error('The adapter did not answer. Unplug it, plug it back in and try again');
    await this.configure();
    await this.send('ATSP0'); // auto protocol
    const id = await this.send('ATI').catch(() => null);
    if (id?.text) this._adapterId = id.text;
    this._protocol = 'auto';
    await this.readVoltage();
  }

  /** The settings everything else relies on. A missed one is sent again. */
  private async configure() {
    this.timing = { at: '1', st: '32' };
    // echo off, linefeeds off, spaces off, headers on (so the sender is known)
    for (const cmd of ['ATE0', 'ATL0', 'ATS0', 'ATH1']) await this.send(cmd).catch(() => this.send(cmd));
  }

  /** Undo engine-only requests, which would hide every other protocol. */
  private async resetAddressing() {
    if (this._header === '7DF' && !this.oneReply) return;
    this.oneReply = false;
    await this.send('ATD').catch(() => null);
    await this.configure();
    this._header = '7DF';
  }

  private async setTiming(at: string, st: string) {
    if (at !== this.timing.at) await this.send(`ATAT${at}`).catch(() => null);
    if (st !== this.timing.st) await this.send(`ATST${st}`).catch(() => null);
    this.timing = { at, st };
  }

  /**
   * Run `fn` with another reply timeout, then put the old one back. Adaptive
   * timing ("1", "2") learns from the quick engine computer and can cut off
   * slower modules; "0" always waits the full time.
   */
  async withTiming<T>(at: '0' | '1' | '2', st: string, fn: () => Promise<T>): Promise<T> {
    const old = this.timing;
    await this.setTiming(at, st);
    try {
      return await fn();
    } finally {
      await this.setTiming(old.at, old.st);
    }
  }

  /** Voltage at the OBD plug, measured by the adapter itself (works on every car). */
  async readVoltage(): Promise<number | null> {
    const rv = await this.send('ATRV').catch(() => null);
    const v = parseFloat(rv?.text.replace(/[^\d.]/g, '') ?? '');
    if (Number.isNaN(v)) return null;
    this._voltage = v;
    return v;
  }

  /**
   * Find the protocol this car speaks. Automatic search first (it can take
   * many seconds on K-line cars, so it gets a long timeout), then every
   * protocol by hand, because clone adapters often give up too early.
   */
  async negotiate(onTry?: (name: string) => void, only?: Protocol): Promise<boolean> {
    await this.resetAddressing();
    const fixed = this.digitOf(only);
    const attempts = fixed ? [fixed] : [
      ...(this.lastGoodProtocol ? [this.lastGoodProtocol] : []),
      '0',
      ...['6', '8', '7', '9', '3', '5', '4', '2', '1'].filter((d) => d !== this.lastGoodProtocol),
    ];
    for (const digit of attempts) {
      onTry?.(PROTOCOL_BY_NUMBER[digit]);
      if (await this.tryProtocol(digit)) return true;
    }
    await this.send('ATSP0').catch(() => null);
    this._protocol = 'unknown';
    return false;
  }

  private digitOf(p?: Protocol | string): string | undefined {
    return Object.keys(PROTOCOL_BY_NUMBER).find((d) => d !== '0' && PROTOCOL_BY_NUMBER[d] === p);
  }

  /** The protocol that worked last time, tried before anything else. */
  hintProtocol(p?: string) {
    this.lastGoodProtocol ??= this.digitOf(p) ?? null;
  }

  private async tryProtocol(digit: string): Promise<boolean> {
    const set = await this.send(`ATSP${digit}`).catch(() => null);
    if (!set || set.error) return false;
    this._protocol = PROTOCOL_BY_NUMBER[digit];
    const ask = () => this.send('0100', { timeoutMs: digit === '0' ? 20000 : 8000 }).catch(() => null);
    let r = await ask();
    if (r?.error && TRANSIENT.test(r.error)) r = await ask();
    if (!r || r.error || !r.frames.some((f) => f.service === 0x41)) return false;
    if (digit === '0') await this.refreshProtocol();
    this.lastGoodProtocol = this.digitOf(this._protocol) ?? null;
    this.emitter.emit('protocol', this._protocol);
    return true;
  }

  /** Is the adapter still there, whatever the car does? */
  async alive(): Promise<boolean> {
    return this.send('ATI').then(() => true, () => false);
  }

  /** One quick question to a car that was silent: is the ignition on now? */
  async knock(only?: Protocol): Promise<'car' | 'silent' | 'dead'> {
    if (!(await this.alive())) return 'dead';
    await this.resetAddressing();
    return (await this.tryProtocol(this.digitOf(only) ?? this.lastGoodProtocol ?? '0')) ? 'car' : 'silent';
  }

  /**
   * Run `fn` while talking to one module only, then put everything back.
   * Modules outside 7E0-7E7 need the receive filter moved as well, or the
   * adapter throws their replies away.
   */
  async withTarget<T>(t: CanTarget, fn: () => Promise<T>): Promise<T> {
    const restore = this._header;
    const obdRange = /^7E[0-7]$/.test(t.tx) && !t.sub;
    const ok = async (cmd: string) => {
      const r = await this.send(cmd, { timeoutMs: 1500 }).catch(() => null);
      return !!r && !r.error;
    };
    try {
      await this.setHeader(t.tx);
      if (!obdRange) {
        if (!(await ok(`ATCRA${t.rx}`)) && !((await ok(`ATCF${t.rx}`)) && (await ok('ATCM7FF')))) {
          throw new Error('This adapter cannot listen to other modules (no receive filter command)');
        }
      }
      if (t.sub) {
        if (!(await ok(`ATCEA${t.sub}`))) {
          // Older clones lack this command: switch formatting off and write the whole frame ourselves.
          if (!(await ok('ATCAF0'))) throw new Error('This adapter cannot reach sub-addressed modules');
          this.rawSub = t.sub.toUpperCase();
        }
        await ok(`ATTA${t.sub}`);
        await ok(`ATFCSH${t.tx}`);
        await ok(`ATFCSD${t.sub}300000`);
        await ok('ATFCSM1');
        this.subAddress = parseInt(t.sub, 16);
      }
      // Full reply time for every module: a cut-off answer turns up later, under the next one's name.
      return await this.withTiming('0', '64', fn);
    } finally {
      this.subAddress = null;
      if (t.sub) {
        if (this.rawSub) await ok('ATCAF1');
        else await ok('ATCEA');
        this.rawSub = null;
        await ok('ATTAF1');
        await ok('ATFCSM0');
      }
      if (!obdRange && !(await ok('ATAR'))) {
        await ok('ATCM7F8');
        await ok('ATCF7E8');
      }
      await this.setHeader(restore).catch(() => undefined);
    }
  }

  /** Re-read the detected protocol (after the first request, "auto" resolves to the real one). */
  async refreshProtocol(): Promise<Protocol> {
    const dpn = await this.send('ATDPN').catch(() => null);
    const digit = dpn?.text.replace(/^A/i, '').trim();
    if (digit && PROTOCOL_BY_NUMBER[digit] && PROTOCOL_BY_NUMBER[digit] !== this._protocol) {
      this._protocol = PROTOCOL_BY_NUMBER[digit];
      this.emitter.emit('protocol', this._protocol);
    }
    return this._protocol;
  }

  async close(): Promise<void> {
    this.offData?.();
    this.offState?.();
    this.offData = null;
    this.offState = null;
    if (this.resync) clearTimeout(this.resync);
    this.resync = null;
    this.buffer = '';
    this.failAll('Session closed');
  }

  /** Low-level: send a raw AT or OBD command string and wait for the response. */
  send(cmd: string, opts: { timeoutMs?: number } = {}): Promise<ElmResponse> {
    return new Promise((resolve, reject) => {
      let wire: string | undefined;
      if (this.rawSub && /^([0-9A-F]{2})+$/i.test(cmd)) {
        const n = cmd.length / 2;
        if (n > 6) return reject(new Error('This request is too long for this adapter'));
        wire = `${this.rawSub}0${n}${cmd}`.padEnd(16, '0');
      }
      const p: PendingCmd = {
        cmd,
        wire,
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
    const suffix = this.oneReply && mode === 0x01 && pid !== undefined ? '1' : '';
    const cmd = pid === undefined ? h(mode) : `${h(mode)}${h(pid)}${suffix}`;
    const r = await this.send(cmd);
    return r.error && TRANSIENT.test(r.error) ? this.send(cmd) : r;
  }

  /** Set the request header (ATSH) so we address a specific ECU. */
  async setHeader(header: string): Promise<void> {
    const r = await this.send(`ATSH${header.toUpperCase()}`);
    if (r.error) throw new Error(`Adapter refused header ${header}`);
    this._header = header.toUpperCase();
  }

  private pump() {
    if (this.pending || this.resync || this.queue.length === 0) return;
    const p = (this.pending = this.queue.shift()!);
    p.started = Date.now();
    const text = p.wire ?? p.cmd;
    const line = text.endsWith('\r') ? text : text + '\r';
    this.emitter.emit('log', { dir: 'tx', text, at: p.started });
    this.transport
      .write(asciiEncode(line))
      .catch((e) => this.fail(p, e?.message || 'write failed'));
    p.timer = setTimeout(() => {
      if (this.pending !== p) return;
      this.beginResync();
      this.fail(p, `Timeout after ${p.timeoutMs}ms: ${p.cmd}`);
    }, p.timeoutMs);
  }

  /**
   * After a timeout the adapter still owes a prompt. Sending the next
   * command now would pair it with the old reply and every later value would
   * be off by one. Wait for the late prompt, then interrupt with a space
   * (ignored when idle; a CR would repeat the last command).
   */
  private beginResync() {
    const finish = () => {
      this.resync = null;
      this.buffer = '';
      this.pump();
    };
    this.resync = setTimeout(() => {
      this.transport.write(asciiEncode(' ')).catch(() => undefined);
      this.resync = setTimeout(finish, 500);
    }, 700);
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
    this.buffer = ''; // one command at a time: anything after the prompt is stale
    if (this.resync) {
      clearTimeout(this.resync);
      this.resync = null;
      return this.pump();
    }
    if (!this.pending) return;
    const p = this.pending;
    if (p.timer) clearTimeout(p.timer);
    const clean = payload.replace(/\0/g, '').replace(/\r/g, '\n').replace(/\s+\n/g, '\n').trim();
    this.emitter.emit('log', { dir: 'rx', text: clean, at: Date.now() });
    const { lines, error } = splitReply(clean);
    const isRequest = /^[0-9A-F]{2}/i.test(p.cmd) && !/^AT/i.test(p.cmd);
    const service = isRequest ? parseInt(p.cmd.slice(0, 2), 16) : undefined;
    const frames = isRequest
      ? parseFrames(lines.join('\n'), isCanProtocol(this._protocol), service, this.subAddress)
      : [];
    for (const f of frames) this.emitter.emit('frame', f);
    // Complete frames win over a trailing "NO DATA"; a corrupted reply does not.
    const fatal = error && (frames.length === 0 || /BUFFER|DATA ERROR|STOPPED/.test(error)) && !(frames.length && error === 'NO DATA');
    const noReply = isRequest && lines.length === 0 && !error ? 'NO DATA' : undefined;
    this.pending = null;
    p.resolve({
      cmd: p.cmd,
      text: clean,
      frames: fatal ? [] : frames,
      error: fatal ? error : noReply,
      elapsedMs: Date.now() - p.started,
    });
    this.pump();
  }
}

/** True for ISO 15765-4 (CAN) and for "auto" before detection, which on 2008+ cars is CAN. */
export function isCanProtocol(p: Protocol): boolean {
  return !/9141|14230|J1850/.test(p);
}

function toFrame(bytes: number[], ecu?: string): ElmFrame {
  const service = bytes[0];
  const negative = service === 0x7f;
  return {
    ecu,
    service,
    pid: !negative && bytes.length > 1 ? bytes[1] : undefined,
    data: negative ? bytes.slice(1) : bytes.slice(2),
    raw: bytes,
  };
}

/** Does this line start with the reply we asked for, i.e. the adapter ignored "headers on"? */
const startsWithReply = (b: number[], service?: number) =>
  service !== undefined && (b[0] === service + 0x40 || (b[0] === 0x7f && b[1] === service));

/**
 * K-line (ISO 9141-2 / KWP2000) and J1850 replies with headers on (ATH1):
 * every line is one complete message: 3-byte header (priority/format,
 * target, source), payload, then a checksum/CRC byte. KWP format bytes with
 * a zero length field carry an extra length byte.
 */
function parseKLineFrames(lines: string[], service?: number): ElmFrame[] {
  const out: ElmFrame[] = [];
  for (const line of lines) {
    if (line.length % 2) continue;
    const bytes = Array.from(hexToBytes(line));
    if (startsWithReply(bytes, service)) {
      out.push(toFrame(bytes));
      continue;
    }
    if (bytes.length < 5) continue;
    const fmt = bytes[0];
    const kwpLen = (fmt & 0x80) !== 0 ? fmt & 0x3f : -1;
    const payload = bytes.slice(kwpLen === 0 ? 4 : 3, bytes.length - 1);
    if (payload.length) out.push(toFrame(payload, bytes[2].toString(16).toUpperCase().padStart(2, '0')));
  }
  return out;
}

/** ISO-TP over CAN: reassembles per computer, in arrival order, any number of messages. */
function parseCanFrames(lines: string[], service?: number, sub?: number | null): ElmFrame[] {
  const out: ElmFrame[] = [];
  const open = new Map<string, { total: number; data: number[]; next: number }>();
  const bare: { total: number; data: number[] } = { total: 0, data: [] };

  for (const line of lines) {
    // Headers-off multi-frame: "014", then "0:4902..", "1:....".
    const seg = /^([0-9A-F]):([0-9A-F]+)$/.exec(line);
    if (seg) {
      bare.data.push(...hexToBytes(seg[2]));
      if (bare.total && bare.data.length >= bare.total) {
        out.push(toFrame(bare.data.slice(0, bare.total)));
        bare.total = 0;
        bare.data = [];
      }
      continue;
    }
    if (!/^[0-9A-F]+$/.test(line)) continue;
    if (line.length === 3) {
      bare.total = parseInt(line, 16);
      bare.data = [];
      continue;
    }
    // 11-bit id = 3 digits, so a headered line always has an odd length.
    let ecu: string;
    let rest: string;
    if (line.length % 2 === 1) {
      ecu = line.slice(0, 3);
      rest = line.slice(3);
    } else if (/^1[0-9A-F]{7}/.test(line) && !startsWithReply(Array.from(hexToBytes(line)), service)) {
      ecu = line.slice(0, 8);
      rest = line.slice(8);
    } else {
      out.push(toFrame(Array.from(hexToBytes(line))));
      continue;
    }
    let bytes = Array.from(hexToBytes(rest));
    if (sub !== null && sub !== undefined) {
      if (bytes[0] !== sub) continue; // another module behind the same id
      bytes = bytes.slice(1);
    }
    if (bytes.length < 2) continue;
    const type = bytes[0] >> 4;
    if (type === 0) {
      const len = bytes[0] & 0x0f;
      if (len) out.push(toFrame(bytes.slice(1, 1 + len), ecu));
    } else if (type === 1) {
      open.set(ecu, { total: ((bytes[0] & 0x0f) << 8) | bytes[1], data: bytes.slice(2), next: 1 });
    } else if (type === 2) {
      const m = open.get(ecu);
      if (!m) continue;
      if ((bytes[0] & 0x0f) !== m.next) {
        open.delete(ecu); // a frame was lost: a wrong value is worse than none
        continue;
      }
      m.data.push(...bytes.slice(1));
      m.next = (m.next + 1) & 0x0f;
      if (m.data.length >= m.total) {
        out.push(toFrame(m.data.slice(0, m.total), ecu));
        open.delete(ecu);
      }
    }
  }
  return out;
}

/**
 * Parse adapter text into logical replies. `service` is the request's
 * service byte; it lets replies from adapters that ignore ATH1 be recognised.
 */
export function parseFrames(text: string, can = true, service?: number, sub?: number | null): ElmFrame[] {
  const lines = text
    .toUpperCase()
    .split(/[\r\n]+/)
    .map((l) => l.replace(/\s+/g, ''))
    .filter((l) => /^([0-9A-F]:)?[0-9A-F]+$/.test(l));
  const frames = can ? parseCanFrames(lines, service, sub) : parseKLineFrames(lines, service);
  // "7F xx 78" = still working on it; the real answer follows.
  const waiting = (f: ElmFrame) => f.service === 0x7f && f.data[1] === 0x78;
  return frames.filter((f) => !waiting(f) || !frames.some((g) => g !== f && g.ecu === f.ecu && !waiting(g)));
}

export function describeFrame(f: ElmFrame): string {
  const header = f.ecu ? `[${f.ecu}] ` : '';
  const body = bytesToHex(f.raw);
  return `${header}${body}`;
}

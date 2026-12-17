import { DtcEntry, Transport } from '@unimix/shared-types';
import {
  DtcFraming,
  isPositiveReply,
  parseDtcLines,
  parseFreezeFrameDtc,
  parseKwpDtcs,
  parseUdsDtcs,
  parseVoltage,
} from '../../diagnostics/dtc-parser';
import { ModuleProbe } from '@unimix/shared-types';
import { ELM327Error, TimeoutError } from '../../utils/errors';
import { parseHexBytes, toHex2 } from '../../utils/hex';

export interface RawDtcRead {
  codes: DtcEntry[];
  raw: string[];
}

export interface ELM327Options {
  /** Per-command timeout. Slow protocols (ISO 9141/KWP) may need more than the default. */
  timeoutMs?: number;
}

const ERROR_LINES = /^(NO DATA|UNABLE TO CONNECT|CAN ERROR|BUS ERROR|BUS BUSY|DATA ERROR|BUFFER FULL|STOPPED|\?|ERROR)$/i;
const NOISE_LINES = /^(SEARCHING\.\.\.|BUS INIT:.*OK)$/i;

/**
 * Minimal ELM327 command driver. Commands are serialised (one in flight at a time) and
 * a response is complete when the '>' prompt arrives.
 */
/**
 * Diagnostic services that only READ. Anything else (clear, write, routines, resets,
 * security access, session changes, flashing) is refused by sendReadOnly().
 * 0x3E (tester present) changes nothing and is used to see whether a module exists.
 */
export const READ_ONLY_SERVICES = new Set([0x01, 0x02, 0x03, 0x06, 0x07, 0x09, 0x0a, 0x12, 0x13, 0x17, 0x18, 0x19, 0x1a, 0x21, 0x22, 0x3e]);

/** Raw request in hex, e.g. "0902" or "22F190". Returns the service byte, or throws if not read-only. */
export function assertReadOnly(request: string): number {
  const compact = request.replace(/\s+/g, '').toUpperCase();
  if (!/^([0-9A-F]{2})+$/.test(compact)) throw new ELM327Error(`Not a hex OBD request: "${request}"`);
  const service = parseInt(compact.slice(0, 2), 16);
  if (!READ_ONLY_SERVICES.has(service)) {
    throw new ELM327Error(`Service 0x${compact.slice(0, 2)} is not read-only and is blocked here.`);
  }
  return service;
}

const hex3 = (n: number): string => n.toString(16).toUpperCase().padStart(3, '0');

export class ELM327Driver {
  private buffer = '';
  private pending: { resolve: (raw: string) => void } | null = null;
  private unsubscribe: (() => void) | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private readonly timeoutMs: number;
  private pausedReason: string | null = null;
  /** CAN vs K-Line, learned from ATDP; drives DTC response framing. */
  framing: DtcFraming = 'auto';
  /** Header used when no specific computer is targeted (7DF = everyone, 7E0 = engine only). */
  private defaultHeader = '7DF';
  /** Append "1" to Mode 01 requests so the adapter returns as soon as the one reply arrives. */
  private expectOneReply = false;
  /** True once fast polling is active (shown in the app). */
  fastPolling = false;
  /** Ask for several PIDs in one request (CAN allows up to 6). Chosen by calibrate(). */
  multiPid = false;

  constructor(
    private readonly transport: Transport,
    options: ELM327Options = {},
  ) {
    this.timeoutMs = options.timeoutMs ?? 4000;
  }

  attach(): void {
    if (this.unsubscribe) return;
    this.unsubscribe = this.transport.onData((chunk) => this.onChunk(chunk));
  }

  detach(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.buffer = '';
  }

  private onChunk(chunk: string): void {
    // Nobody is waiting (e.g. the WiFi bridge owns the adapter): don't let the buffer grow.
    if (!this.pending) return;
    this.buffer += chunk;
    const idx = this.buffer.indexOf('>');
    if (idx >= 0 && this.pending) {
      const raw = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 1);
      const { resolve } = this.pending;
      this.pending = null;
      resolve(raw);
    }
  }

  /** Send a command and return the cleaned response lines (echo, noise and blanks removed). */
  /** While paused (bridge active) every command is refused so two conversations never interleave. */
  get paused(): string | null {
    return this.pausedReason;
  }

  setPaused(reason: string | null): void {
    this.pausedReason = reason;
  }

  send(command: string, timeoutMs: number = this.timeoutMs): Promise<string[]> {
    if (this.pausedReason) return Promise.reject(new ELM327Error(this.pausedReason));
    const run = (): Promise<string[]> => this.sendNow(command, timeoutMs);
    const next = this.chain.then(run, run);
    this.chain = next.catch(() => undefined);
    return next;
  }

  private sendNow(command: string, timeoutMs: number): Promise<string[]> {
    return new Promise<string[]>((resolve, reject) => {
      this.buffer = '';
      const timer = setTimeout(() => {
        this.pending = null;
        reject(new TimeoutError(`ELM327 timeout waiting for response to "${command}"`));
      }, timeoutMs);
      this.pending = {
        resolve: (raw) => {
          clearTimeout(timer);
          const lines = raw
            .split(/[\r\n]+/)
            .map((l) => l.trim())
            .filter((l) => l.length > 0 && l.toUpperCase() !== command.toUpperCase())
            .filter((l) => !NOISE_LINES.test(l));
          resolve(lines);
        },
      };
      this.transport.write(`${command}\r`).catch((err: unknown) => {
        clearTimeout(timer);
        this.pending = null;
        reject(err instanceof Error ? err : new Error(String(err)));
      });
    });
  }

  /** Reset and configure the adapter: echo off, linefeeds off, headers off, auto protocol. */
  async initialize(): Promise<string> {
    const reset = await this.send('ATZ', 8000);
    await this.send('ATE0');
    await this.send('ATL0');
    await this.send('ATS0');
    await this.send('ATH0');
    await this.send('ATSP0');
    return reset.join(' ');
  }

  async describeProtocol(): Promise<string | undefined> {
    try {
      const lines = await this.send('ATDP');
      return lines[0];
    } catch {
      return undefined;
    }
  }

  /** Run an OBD request and return the data bytes after the mode/PID echo. */
  async queryPid(mode: number, pid: number, timeoutMs?: number): Promise<number[]> {
    const suffix = this.expectOneReply && mode === 0x01 ? '1' : '';
    const lines = await this.send(`${toHex2(mode)}${toHex2(pid)}${suffix}`, timeoutMs);
    this.throwOnError(lines);
    for (const line of lines) {
      const bytes = parseHexBytes(line);
      if (bytes[0] === mode + 0x40 && bytes[1] === pid) {
        return bytes.slice(2);
      }
    }
    throw new ELM327Error(`Unexpected response to ${toHex2(mode)}${toHex2(pid)}: ${lines.join(' | ')}`);
  }

  private throwOnError(lines: string[]): void {
    const bad = lines.find((l) => ERROR_LINES.test(l));
    if (bad) throw new ELM327Error(bad.toUpperCase());
  }

  /** Walk the 00/20/40/... bitmask chain and return the set of supported Mode 01 PIDs. */
  async supportedPids(): Promise<Set<number>> {
    const supported = new Set<number>();
    for (let base = 0x00; base <= 0xc0; base += 0x20) {
      let data: number[];
      try {
        data = await this.queryPid(0x01, base);
      } catch (err) {
        if (base === 0x00) throw err;
        break;
      }
      if (data.length < 4) break;
      for (let i = 0; i < 32; i++) {
        const byte = data[Math.floor(i / 8)];
        if ((byte >> (7 - (i % 8))) & 1) supported.add(base + i + 1);
      }
      // PID base+0x20 set means the next range exists.
      if (!supported.has(base + 0x20)) break;
    }
    return supported;
  }

  /** Mode 09 PID 02. Handles CAN multi-frame ("0:", "1:") and per-line K-Line responses. */
  async readVin(): Promise<string | undefined> {
    const lines = await this.send('0902', 6000);
    if (lines.some((l) => ERROR_LINES.test(l))) return undefined;
    const bytes: number[] = [];
    for (const rawLine of lines) {
      let line = rawLine;
      const frame = /^([0-9A-F]):(.*)$/i.exec(line);
      if (frame) line = frame[2];
      else if (/^[0-9A-F]{3}$/i.test(line)) continue; // CAN length header, e.g. "014"
      let lineBytes = parseHexBytes(line);
      if (lineBytes[0] === 0x49 && lineBytes[1] === 0x02) lineBytes = lineBytes.slice(3);
      bytes.push(...lineBytes);
    }
    const vin = bytes
      .filter((b) => (b >= 0x30 && b <= 0x39) || (b >= 0x41 && b <= 0x5a))
      .map((b) => String.fromCharCode(b))
      .join('');
    return vin.length >= 17 ? vin.slice(-17) : undefined;
  }

  /** Mode 03 (stored, 0x43) or Mode 07 (pending, 0x47) trouble codes, with the raw reply for the report. */
  async readDtcsRaw(mode: 0x03 | 0x07): Promise<RawDtcRead> {
    const lines = await this.send(toHex2(mode), 6000);
    const bad = lines.find((l) => ERROR_LINES.test(l) && !/^NO DATA$/i.test(l));
    if (bad) throw new ELM327Error(bad.toUpperCase());
    return { codes: parseDtcLines(lines, mode === 0x03 ? 0x43 : 0x47, this.framing), raw: lines };
  }

  async readDtcs(): Promise<DtcEntry[]> {
    return (await this.readDtcsRaw(0x03)).codes;
  }

  async readPendingDtcs(): Promise<DtcEntry[]> {
    return (await this.readDtcsRaw(0x07)).codes;
  }

  /** Mode 02 PID 02 frame 00: the DTC that triggered the freeze frame. */
  async readFreezeFrameDtc(): Promise<{ dtc?: DtcEntry; raw: string[] }> {
    const lines = await this.send('020200', 5000);
    if (lines.some((l) => ERROR_LINES.test(l))) return { raw: lines };
    return { dtc: parseFreezeFrameDtc(lines), raw: lines };
  }

  /**
   * Mode 02 (freeze frame) value of one PID, frame 0: request "02 PP 00", reply "42 PP 00 data".
   * Returns undefined when this ECU did not record that PID.
   */
  async readFreezeFramePid(pid: number, dataBytes: number): Promise<number[] | undefined> {
    const lines = await this.send(`02${toHex2(pid)}00`, 3000);
    if (lines.some((l) => ERROR_LINES.test(l))) return undefined;
    for (const line of lines) {
      const bytes = parseHexBytes(line);
      if (bytes[0] !== 0x42 || bytes[1] !== pid) continue;
      const rest = bytes.slice(2);
      // Standard: a frame-number byte precedes the data. Tolerate ECUs that leave it out.
      const data = rest.length > dataBytes ? rest.slice(1, 1 + dataBytes) : rest.slice(0, dataBytes);
      return data.length === dataBytes ? data : undefined;
    }
    return undefined;
  }

  /**
   * Read several Mode 01 PIDs. With multiPid on, they go in groups of up to 6 per request,
   * so the adapter's reply wait is paid once per group instead of once per PID.
   * `sizes` maps each PID to its data length so a combined reply can be split.
   */
  async readPids(pids: number[], sizes: Map<number, number>): Promise<Map<number, number[]>> {
    const out = new Map<number, number[]>();
    if (!this.multiPid) {
      for (const pid of pids) {
        try {
          out.set(pid, await this.queryPid(0x01, pid));
        } catch {
          /* not supported / no reply */
        }
      }
      return out;
    }
    for (let i = 0; i < pids.length; i += 6) {
      const group = pids.slice(i, i + 6);
      let lines: string[];
      try {
        lines = await this.send(`01${group.map(toHex2).join('')}`, 3000);
      } catch {
        continue;
      }
      if (lines.some((l) => ERROR_LINES.test(l))) continue;
      const framed = lines.filter((l) => /^[0-9A-F]:/i.test(l));
      const messages = framed.length
        ? [framed.flatMap((l) => parseHexBytes(l.replace(/^[0-9A-F]:/i, '')))]
        : lines.map((l) => parseHexBytes(l));
      for (const b of messages) {
        if (b[0] !== 0x41) continue;
        let k = 1;
        while (k < b.length) {
          const pid = b[k];
          const n = sizes.get(pid);
          if (n === undefined || !group.includes(pid) || k + 1 + n > b.length) break;
          if (!out.has(pid)) out.set(pid, b.slice(k + 1, k + 1 + n));
          k += 1 + n;
        }
      }
    }
    return out;
  }

  /**
   * Pick the faster way to read live data on THIS adapter and car: one PID per request
   * (fast when "expect 1 reply" works) or up to 6 per request (fast on clones that must
   * wait out their timeout). Times three PIDs both ways and keeps the winner.
   */
  async calibrate(probe: number[], sizes: Map<number, number>): Promise<{ multiPid: boolean; singleMs: number; multiMs: number }> {
    this.multiPid = false;
    const pids = probe.slice(0, 3);
    if (pids.length < 2) return { multiPid: false, singleMs: 0, multiMs: 0 };
    let t = Date.now();
    const single = await this.readPids(pids, sizes);
    const singleMs = Date.now() - t;
    this.multiPid = true;
    t = Date.now();
    const multi = await this.readPids(pids, sizes);
    const multiMs = Date.now() - t;
    const multiWorks = multi.size === pids.length && single.size === pids.length;
    this.multiPid = multiWorks && multiMs < singleMs * 0.8;
    return { multiPid: this.multiPid, singleMs, multiMs };
  }

  /** Mode 04. Callers must have enforced confirmation + a prior export (see ecu-session / mobile link). */
  async clearDtcs(): Promise<string> {
    const lines = await this.send('04', 5000);
    this.throwOnError(lines);
    return lines.join(' ');
  }

  /** ATRV battery voltage as seen by the adapter. */
  async readVoltage(): Promise<number | undefined> {
    try {
      return parseVoltage(await this.send('ATRV', 1500));
    } catch {
      return undefined;
    }
  }

  async setProtocol(atsp: 'ATSP0' | 'ATSP3' | 'ATSP6'): Promise<void> {
    await this.send(atsp, 2000);
  }

  /** Learn CAN vs K-Line from the adapter's protocol description. */
  async detectFraming(): Promise<string | undefined> {
    const desc = await this.describeProtocol();
    if (desc) this.framing = /CAN/i.test(desc) ? 'can' : /ISO|KWP|J1850|PWM|VPW/i.test(desc) ? 'kline' : 'auto';
    return desc;
  }

  // ----- addressing (CAN only) -----

  /** Send requests to one computer (e.g. "7E0" = engine, "7E1" = gearbox) instead of all. */
  async setTarget(requestId: string | null): Promise<void> {
    if (this.framing !== 'can') return;
    await this.send(`ATSH${requestId ?? this.defaultHeader}`, 1500);
  }

  /**
   * Fast live polling. Asking everyone (7DF) makes every computer that knows the PID answer,
   * so the adapter waits out its full timeout after each request (about 0.2 s each; on a
   * car where the gearbox also answers, ~10 readings took ~2 s). Instead: talk to the engine
   * only (7E0), tell the adapter to expect exactly one reply, and use aggressive adaptive
   * timing. Each step is tested and silently dropped if this adapter does not support it.
   */
  async enableFastPolling(): Promise<{ physical: boolean; oneReply: boolean }> {
    await this.send('ATAT2', 1500).catch(() => undefined);
    let physical = false;
    if (this.framing === 'can') {
      try {
        await this.send('ATSH7E0', 1500);
        const data = await this.queryPid(0x01, 0x00, 2000);
        physical = data.length >= 4;
      } catch {
        physical = false;
      }
      if (physical) {
        this.defaultHeader = '7E0';
      } else {
        await this.send('ATSH7DF', 1500).catch(() => undefined);
      }
    }
    let oneReply = false;
    if (physical) {
      this.expectOneReply = true;
      try {
        const data = await this.queryPid(0x01, 0x00, 2000);
        oneReply = data.length >= 4;
      } catch {
        oneReply = false;
      }
      if (!oneReply) this.expectOneReply = false;
    }
    this.fastPolling = physical;
    return { physical, oneReply };
  }

  /** Any request that passes the read-only whitelist, sent as-is. */
  async sendReadOnly(request: string, timeoutMs = 3000): Promise<string[]> {
    assertReadOnly(request);
    return this.send(request.replace(/\s+/g, '').toUpperCase(), timeoutMs);
  }

  /**
   * Deep-scan one diagnostic address with read-only requests: tester-present to see if
   * anything answers, then ask for trouble codes in both the UDS (0x19) and KWP (0x18)
   * dialects, and for identification. Every raw reply is kept.
   */
  async probeModule(requestId: number, label = 'unknown'): Promise<ModuleProbe> {
    const responseId = requestId + 8;
    const probe: ModuleProbe = {
      address: hex3(requestId),
      responseAddress: hex3(responseId),
      label,
      present: false,
      dtcs: [],
      raw: {},
    };
    const ask = async (req: string): Promise<string[]> => {
      try {
        const lines = await this.sendReadOnly(req, 1500);
        probe.raw[req] = lines;
        return lines;
      } catch (e) {
        probe.raw[req] = [`ERROR: ${e instanceof Error ? e.message : String(e)}`];
        return [];
      }
    };
    await this.send(`ATSH${hex3(requestId)}`, 1500);
    try {
      await this.send(`ATCRA${hex3(responseId)}`, 1500);
    } catch {
      /* older clones lack ATCRA; replies from other modules may then mix in */
    }
    try {
      const alive = await ask('3E00');
      const answered = alive.some((l) => !/NO DATA|ERROR|\?|STOPPED|UNABLE|CAN ERROR/i.test(l) && l.trim().length > 0);
      if (!answered) return probe;
      probe.present = true;
      const uds = await ask('1902FF');
      if (isPositiveReply(uds, 0x19)) {
        probe.protocol = 'uds';
        probe.dtcs = parseUdsDtcs(uds);
      } else {
        const kwp = await ask('1800FF00');
        if (isPositiveReply(kwp, 0x18)) {
          probe.protocol = 'kwp';
          probe.dtcs = parseKwpDtcs(kwp);
        } else {
          probe.protocol = 'unknown';
        }
      }
      await ask(probe.protocol === 'kwp' ? '1A90' : '22F190');
      return probe;
    } finally {
      await this.send('ATAR', 1500).catch(() => undefined);
      await this.send(`ATSH${this.defaultHeader}`, 1500).catch(() => undefined);
    }
  }
}

export { decodeDtcWord as decodeDtc } from '../../diagnostics/dtc-parser';

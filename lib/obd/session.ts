import { Transport } from '../transport/types';
import { Emitter } from '../util/emitter';
import { Elm327 } from './elm327';
import {
  clearDtcs,
  discoverSupportedPids,
  readCalibrationIds,
  readDtcs,
  readFreezeFrame,
  readPid,
  readReadiness,
  readVin,
  type FreezeFrame,
  type Readiness,
  type ReadingSample,
} from './modes';
import { Dtc } from './dtc';
import { scanEcus, COMMON_ECUS, EcuProbeResult, EcuDescriptor } from './scan';
import { EnhancedPoller } from './enhanced';
import { runSelfTest, SelfTestResult } from './selftest';

export type SessionPhase =
  | 'idle'
  | 'connecting'
  | 'initializing'
  | 'identifying'
  | 'ready'
  | 'closed'
  | 'error';

/**
 * Health of the live link, separate from the setup phase:
 * - live: readings are arriving.
 * - reconnecting: the link dropped; retrying with exponential backoff.
 * - disconnected: retries exhausted (or never connected). Values are stale.
 */
export type LinkState = 'live' | 'reconnecting' | 'disconnected';

export interface LinkStatus {
  state: LinkState;
  attempt: number;
  /** When the next automatic retry happens (ms epoch), while reconnecting. */
  nextRetryAt?: number;
  reason?: string;
}

export interface SessionSummary {
  phase: SessionPhase;
  protocol: string;
  adapterLabel: string;
  voltage: number;
  vin: string | null;
  cals: { id: string; cvn?: string }[];
  supported: number[];
  phaseMessage: string;
  fastPath: boolean;
  error?: string;
}

export interface SessionEvents {
  phase: { phase: SessionPhase; message: string };
  reading: ReadingSample;
  readings: ReadingSample[];
  log: { dir: 'tx' | 'rx'; text: string; at: number };
  warning: string;
  link: LinkStatus;
}

/** PIDs read on every polling round; everything else rotates in the slow tier. */
export const FAST_TIER = new Set([0x0c, 0x0d, 0x11, 0x04, 0x0e, 0x10, 0x0b, 0x24, 0x34, 0x45, 0x49]);

export interface SessionOptions {
  /** Backoff between reconnect attempts, ms. The last value repeats. */
  backoffMs?: number[];
  /** Give up automatic retries after this many attempts (manual Reconnect still works). */
  maxAttempts?: number;
  /** Consecutive polling rounds with zero answers before the link counts as lost. */
  deadRounds?: number;
  /** Slow-tier PIDs added to each round. */
  slowPerRound?: number;
  /** Delay before re-arming the loop after a round (0 = as fast as the adapter answers). */
  roundGapMs?: number;
}

/**
 * High-level garage session that owns the ELM transport, polls PIDs and
 * exposes safe, labelled operations for reading and clearing DTCs across all
 * responding ECUs.
 *
 * Writes are limited to Mode 04 "clear DTCs" — the only standard OBD-II
 * write — and each one requires explicit confirmation at the caller.
 */
export class ObdSession {
  private emitter = new Emitter<SessionEvents>();
  readonly elm: Elm327;
  private loopTimer: ReturnType<typeof setTimeout> | null = null;
  private polling: number[] = [];
  private requested: number[] = [];
  private slowCursor = 0;
  private enhanced: EnhancedPoller | null = null;
  private emptyRounds = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private wantPolling = false;
  private readonly opts: Required<SessionOptions>;
  private _link: LinkStatus = { state: 'disconnected', attempt: 0 };
  private _summary: SessionSummary = {
    phase: 'idle',
    protocol: 'unknown',
    adapterLabel: '',
    voltage: 0,
    vin: null,
    cals: [],
    supported: [],
    phaseMessage: '',
    fastPath: false,
  };

  constructor(
    readonly transport: Transport,
    options: SessionOptions = {},
  ) {
    this.opts = {
      backoffMs: options.backoffMs ?? [1000, 2000, 4000, 8000, 16000, 30000],
      maxAttempts: options.maxAttempts ?? 10,
      deadRounds: options.deadRounds ?? 3,
      slowPerRound: options.slowPerRound ?? 2,
      roundGapMs: options.roundGapMs ?? 0,
    };
    this.elm = new Elm327(transport);
    this.elm.onLog((l) => this.emitter.emit('log', l));
    this.elm.onLost((reason) => this.handleLost(`Adapter link ${reason}`));
  }

  get summary(): SessionSummary {
    return this._summary;
  }
  get link(): LinkStatus {
    return this._link;
  }
  /** PIDs actually being polled (requested ∩ supported). */
  get activePids(): number[] {
    return this.polling;
  }
  get enhancedPoller(): EnhancedPoller | null {
    return this.enhanced;
  }

  on<K extends keyof SessionEvents>(e: K, cb: (p: SessionEvents[K]) => void) {
    return this.emitter.on(e, cb);
  }

  private setPhase(phase: SessionPhase, message: string, error?: string) {
    this._summary = { ...this._summary, phase, phaseMessage: message, error };
    this.emitter.emit('phase', { phase, message });
  }

  private setLink(next: LinkStatus) {
    this._link = next;
    this.emitter.emit('link', next);
  }

  /** Open the adapter, identify the car, discover supported PIDs, enable the fast path. */
  async start(): Promise<void> {
    this.stopped = false;
    this.setPhase('connecting', 'Opening adapter link');
    await this.transport.connect();
    await this.initialize(true);
    this.setLink({ state: 'live', attempt: 0 });
  }

  private async initialize(identify: boolean): Promise<void> {
    this.setPhase('initializing', 'ELM327 reset and auto-protocol');
    await this.elm.open();
    this._summary.protocol = this.elm.protocol;
    this._summary.adapterLabel = this.elm.adapterId;
    this._summary.voltage = this.elm.voltage;

    if (identify) {
      this.setPhase('identifying', 'Reading VIN and calibration IDs');
      this._summary.vin = await readVin(this.elm).catch(() => null);
      this._summary.cals = await readCalibrationIds(this.elm).catch(() => []);
    }
    const supported = await discoverSupportedPids(this.elm).catch(() => new Set<number>());
    this._summary.protocol = await this.elm.refreshProtocol().catch(() => this.elm.protocol);
    this._summary.supported = Array.from(supported).sort((a, b) => a - b);
    const fast = await this.elm.enableFastPath().catch(() => ({ engineOnly: false, oneReply: false }));
    this._summary.fastPath = fast.engineOnly && fast.oneReply;
    this.applyPollingFilter();
    this.setPhase('ready', `Protocol: ${this.elm.protocol}${this._summary.fastPath ? ' · fast' : ''}`);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.wantPolling = false;
    this.stopPolling();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    try {
      await this.elm.close();
    } catch {}
    try {
      await this.transport.disconnect();
    } catch {}
    this.setLink({ state: 'disconnected', attempt: 0 });
    this.setPhase('closed', 'Session closed');
  }

  /** Requested PIDs; only the ones the ECU reports as supported are polled. */
  setPollingPids(pids: number[]) {
    this.requested = [...new Set(pids)];
    this.applyPollingFilter();
  }

  private applyPollingFilter() {
    const sup = new Set(this._summary.supported);
    // If discovery failed entirely, poll what was asked rather than nothing.
    this.polling = sup.size > 0 ? this.requested.filter((p) => sup.has(p)) : [...this.requested];
    this.slowCursor = 0;
  }

  /** Turn on Toyota/Lexus Mode 21 polling (slow tier, with per-PID fallback). */
  enableEnhanced(poller: EnhancedPoller = new EnhancedPoller()) {
    this.enhanced = poller;
  }
  disableEnhanced() {
    this.enhanced = null;
  }

  /** Back-compat: a fixed gap between rounds (default 0: run as fast as the adapter answers). */
  setPollInterval(ms: number) {
    this.opts.roundGapMs = Math.max(0, ms);
  }

  /** One polling round: all fast PIDs, a few slow PIDs in rotation, one enhanced PID. */
  async pollOnce(): Promise<ReadingSample[]> {
    const fast = this.polling.filter((p) => FAST_TIER.has(p));
    const slow = this.polling.filter((p) => !FAST_TIER.has(p));
    const batch = [...fast];
    for (let k = 0; k < Math.min(this.opts.slowPerRound, slow.length); k++) {
      batch.push(slow[(this.slowCursor + k) % slow.length]);
    }
    if (slow.length) this.slowCursor = (this.slowCursor + this.opts.slowPerRound) % slow.length;

    const samples: ReadingSample[] = [];
    let answered = 0;
    let attempted = 0;
    for (const pid of batch) {
      if (this.stopped || this._link.state !== 'live') break;
      attempted++;
      try {
        const s = await readPid(this.elm, pid);
        if (s.ok) answered++;
        samples.push(s);
        this.emitter.emit('reading', s);
      } catch {
        /* timeout / transport error: counted below */
      }
    }
    if (this.enhanced && this._link.state === 'live' && !this.stopped) {
      for (const s of await this.enhanced.next(this.elm, 1)) {
        answered++;
        samples.push(s);
        this.emitter.emit('reading', s);
      }
    }
    if (samples.length) this.emitter.emit('readings', samples);
    // Rounds where nothing answered (adapter unplugged, ignition off, BT stalled).
    if (attempted > 0 && answered === 0) {
      this.emptyRounds++;
      if (this.emptyRounds >= this.opts.deadRounds) this.handleLost('No answers from the car');
    } else {
      this.emptyRounds = 0;
    }
    return samples;
  }

  startPolling(): void {
    this.wantPolling = true;
    if (this.loopTimer) return;
    const tick = async () => {
      if (!this.loopTimer || this.stopped) return;
      if (this._link.state === 'live') await this.pollOnce();
      if (!this.loopTimer || this.stopped) return;
      this.loopTimer = setTimeout(tick, this._link.state === 'live' ? this.opts.roundGapMs : 250);
    };
    this.loopTimer = setTimeout(tick, 0);
  }

  stopPolling(): void {
    if (this.loopTimer) clearTimeout(this.loopTimer);
    this.loopTimer = null;
  }

  // ----- disconnect detection & reconnect -----

  private handleLost(reason: string) {
    if (this.stopped || this._link.state !== 'live') return;
    this.emptyRounds = 0;
    this.emitter.emit('warning', `${reason}. Reconnecting…`);
    this.scheduleReconnect(1, reason);
  }

  private scheduleReconnect(attempt: number, reason?: string) {
    if (this.stopped) return;
    if (attempt > this.opts.maxAttempts) {
      this.setLink({ state: 'disconnected', attempt: attempt - 1, reason: reason ?? 'Gave up reconnecting' });
      return;
    }
    const b = this.opts.backoffMs;
    const delay = b[Math.min(attempt - 1, b.length - 1)];
    this.setLink({ state: 'reconnecting', attempt, nextRetryAt: Date.now() + delay, reason });
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => void this.tryReconnect(attempt), delay);
  }

  private async tryReconnect(attempt: number): Promise<boolean> {
    this.reconnectTimer = null;
    if (this.stopped) return false;
    try {
      try {
        await this.elm.close();
      } catch {}
      try {
        await this.transport.disconnect();
      } catch {}
      await this.transport.connect();
      await this.initialize(false);
      this.setLink({ state: 'live', attempt: 0 });
      this.emptyRounds = 0;
      if (this.wantPolling) this.startPolling();
      return true;
    } catch (e: any) {
      this.scheduleReconnect(attempt + 1, e?.message ?? 'reconnect failed');
      return false;
    }
  }

  /** Manual Reconnect button: try now, resetting the backoff. */
  async reconnectNow(): Promise<boolean> {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.stopped = false;
    this.setLink({ state: 'reconnecting', attempt: 1, nextRetryAt: Date.now() });
    return this.tryReconnect(1);
  }

  // ----- diagnostics -----

  async readAllDtcs(): Promise<{ stored: Dtc[]; pending: Dtc[]; permanent: Dtc[] }> {
    return readDtcs(this.elm);
  }

  async readFreezeFrame(): Promise<FreezeFrame | null> {
    return readFreezeFrame(this.elm);
  }

  async readReadiness(): Promise<Readiness | null> {
    return readReadiness(this.elm);
  }

  async selfTest(): Promise<SelfTestResult> {
    return runSelfTest(this.elm);
  }

  async clearDtcsWithConfirm(confirmed: boolean): Promise<boolean> {
    if (!confirmed) throw new Error('Clear not confirmed');
    this.emitter.emit('warning', 'Issuing Mode 04 — clears emissions DTCs and freeze frame');
    // Mode 04 goes to every emissions computer.
    const restore = this.elm.currentHeader;
    if (restore !== '7DF') await this.elm.setHeader('7DF').catch(() => undefined);
    try {
      return await clearDtcs(this.elm);
    } finally {
      if (restore !== '7DF') await this.elm.setHeader(restore).catch(() => undefined);
    }
  }

  async scanAllEcus(
    onProgress?: (p: { done: number; total: number; current: EcuDescriptor }) => void,
    candidates: EcuDescriptor[] = COMMON_ECUS,
  ): Promise<EcuProbeResult[]> {
    return scanEcus(this.elm, candidates, onProgress);
  }
}

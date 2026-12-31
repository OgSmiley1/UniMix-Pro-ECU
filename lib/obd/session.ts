import { Transport } from '../transport/types';
import { Emitter } from '../util/emitter';
import { CanTarget, Elm327, ElmResponse, Protocol } from './elm327';
import {
  discoverSupportedPids,
  readCalibrationIds,
  readFreezeFrame,
  readPid,
  readReadiness,
  readVin,
  type FreezeFrame,
  type Readiness,
  type ReadingSample,
} from './modes';
import {
  CarModule,
  ClearReport,
  LEXUS_MODULES,
  ModuleReport,
  ScanProgress,
  clearModule,
  discoverModules,
  scanModules,
} from './modules';
import { ExtrasPoller } from './extras';
import { compileFormula, Formula } from './formula';
import { NOT_LIVE, PIDS } from './pids';
import { classifyCommand } from './guard';
import { runSelfTest, SelfTestResult } from './selftest';

/** A user's change to a built-in reading. */
export interface ReadingEdit {
  name: string;
  unit: string;
  formula: string;
}

export interface LogLine {
  dir: 'tx' | 'rx';
  text: string;
  at: number;
}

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
/** 'waiting': the adapter is connected but the car is silent, usually ignition off. */
export type LinkState = 'live' | 'waiting' | 'reconnecting' | 'disconnected';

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
  log: LogLine;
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
  /** Least time between visits to other modules, so the main gauges stay quick. */
  extrasGapMs?: number;
  /** How often a silent car is asked whether the ignition is on. */
  knockMs?: number;
  /** Protocol that worked last time, tried first. */
  hint?: string;
  /** Pause between a clear and the read that checks it. */
  settleMs?: number;
  /** Delay before re-arming the loop after a round (0 = as fast as the adapter answers). */
  roundGapMs?: number;
}

/**
 * High-level garage session that owns the ELM transport, polls PIDs and
 * offers labelled operations for reading and clearing codes in every module.
 *
 * Only one job uses the adapter at a time: polling pauses while a scan, a
 * clear or a console command runs, so replies can never be mixed up.
 * Anything that changes the car needs explicit confirmation by the caller.
 */
export class ObdSession {
  private emitter = new Emitter<SessionEvents>();
  readonly elm: Elm327;
  private loopTimer: ReturnType<typeof setTimeout> | null = null;
  private polling: number[] = [];
  private requested: number[] = [];
  private slowCursor = 0;
  private everything = false;
  private extras: ExtrasPoller | null = null;
  private edits = new Map<number, ReadingEdit & { fn: Formula }>();
  private round = 0;
  private extrasAt = 0;
  private focus: number[] | null = null;
  private bus: Promise<unknown> = Promise.resolve();
  private waiting = 0;
  private protocolChoice: Protocol = 'auto';
  /** Recent adapter traffic, for the console and for sharing when something looks wrong. */
  readonly log: LogLine[] = [];
  private emptyRounds = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private knockTimer: ReturnType<typeof setTimeout> | null = null;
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
      maxAttempts: options.maxAttempts ?? 30,
      deadRounds: options.deadRounds ?? 3,
      slowPerRound: options.slowPerRound ?? 2,
      roundGapMs: options.roundGapMs ?? 0,
      settleMs: options.settleMs ?? 1000,
      extrasGapMs: options.extrasGapMs ?? 1500,
      knockMs: options.knockMs ?? 3000,
      hint: options.hint ?? '',
    };
    this.elm = new Elm327(transport);
    this.elm.hintProtocol(this.opts.hint);
    this.elm.onLog((l) => {
      this.log.push(l);
      if (this.log.length > 4000) this.log.splice(0, 1000);
      this.emitter.emit('log', l);
    });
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
  get extrasPoller(): ExtrasPoller | null {
    return this.extras;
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
    this.setLinkFound(await this.initialize(true));
  }

  /** Wait for the adapter to be free, then hold it for the whole job. */
  private exclusive<T>(job: () => Promise<T>): Promise<T> {
    this.waiting++;
    const run = this.bus.then(() => {
      this.waiting--;
      return job();
    });
    this.bus = run.catch(() => undefined);
    return run;
  }

  private setLinkFound(found: boolean) {
    if (this.stopped) return;
    if (found) this.setLink({ state: 'live', attempt: 0 });
    else this.waitForCar();
  }

  /** Keep the adapter link and ask now and then, so turning the key is all it takes. */
  private waitForCar() {
    this.emptyRounds = 0;
    this.setLink({ state: 'waiting', attempt: 0, reason: 'The car is not answering' });
    const since = Date.now();
    const next = () => {
      // Ask less often after two minutes: a parked car should be left to sleep.
      const ms = Date.now() - since < 120_000 ? this.opts.knockMs : this.opts.knockMs * 10;
      this.knockTimer = setTimeout(() => void this.exclusive(ask).then((again) => again && next(), () => undefined), ms);
    };
    const ask = async (): Promise<boolean> => {
      if (this.stopped || this._link.state !== 'waiting') return false;
      const who = await this.elm.knock(this.protocolChoice);
      if (this.stopped || this._link.state !== 'waiting') return false;
      if (who === 'dead') this.handleLost('The adapter stopped answering');
      if (who !== 'car' || !(await this.identify(false))) return who !== 'dead';
      this.extras?.retry();
      this.setLinkFound(true);
      return false;
    };
    if (this.knockTimer) clearTimeout(this.knockTimer);
    next();
  }

  private async initialize(first: boolean): Promise<boolean> {
    this.setPhase('initializing', 'Starting the adapter');
    await this.elm.open();
    this._summary.adapterLabel = this.elm.adapterId;
    this._summary.voltage = this.elm.voltage;
    return this.identify(first);
  }

  /** Find the protocol, then learn who the car is and what it can report. */
  private async identify(details: boolean): Promise<boolean> {
    const found = await this.elm.negotiate((name) => {
      this.setPhase('initializing', name === 'auto' ? 'Searching for the car’s protocol' : `Trying ${name}`);
    }, this.protocolChoice);
    this._summary.protocol = this.elm.protocol;
    if (!found) {
      this._summary.fastPath = false;
      this.applyPollingFilter();
      this.setPhase('ready', 'Adapter OK, car not answering');
      this.emitter.emit('warning', 'The adapter works, but the car did not answer on any protocol. Turn the ignition ON.');
      return false;
    }
    if (details || !this._summary.supported.length) {
      this.setPhase('identifying', 'Reading VIN and supported readings');
      this._summary.vin = await readVin(this.elm).catch(() => null);
      this._summary.cals = await readCalibrationIds(this.elm).catch(() => []);
    }
    const supported = await discoverSupportedPids(this.elm).catch(() => new Set<number>());
    if (supported.size) this._summary.supported = [...supported].sort((a, b) => a - b);
    const fast = await this.elm.enableFastPath().catch(() => ({ engineOnly: false, oneReply: false }));
    this._summary.fastPath = fast.engineOnly && fast.oneReply;
    this.applyPollingFilter();
    this.setPhase('ready', `Protocol: ${this.elm.protocol}`);
    return true;
  }

  /** Force one protocol, or go back to finding it automatically. */
  async useProtocol(choice: Protocol): Promise<boolean> {
    this.protocolChoice = choice;
    return this.exclusive(async () => {
      this._summary.supported = [];
      const found = await this.identify(true);
      if (this._link.state === 'live' || this._link.state === 'waiting') this.setLinkFound(found);
      return found;
    });
  }
  get protocolMode(): Protocol {
    return this.protocolChoice;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.wantPolling = false;
    this.stopPolling();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    if (this.knockTimer) clearTimeout(this.knockTimer);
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
    this.everything = false;
    this.requested = [...new Set(pids)];
    this.applyPollingFilter();
  }

  /** Poll every reading the car says it has, including ones this app cannot decode. */
  pollEverything() {
    this.requested = PIDS.map((p) => p.pid);
    this.everything = true;
    this.applyPollingFilter();
  }

  /**
   * Some cars and clone adapters report too short a list. Ask for every known
   * reading once and keep whatever really answers. Returns the new ones.
   */
  async tryUnlisted(onProgress?: (p: ScanProgress) => void): Promise<number[]> {
    return this.exclusive(async () => {
      const have = new Set(this._summary.supported);
      const todo = PIDS.filter((p) => !have.has(p.pid));
      const found: number[] = [];
      for (const [i, def] of todo.entries()) {
        if (this._link.state !== 'live') break;
        onProgress?.({ done: i, total: todo.length, label: def.name });
        const s = await readPid(this.elm, def.pid).catch(() => null);
        if (s?.ok) found.push(def.pid);
      }
      this._summary.supported = [...have, ...found].sort((a, b) => a - b);
      this.applyPollingFilter();
      return found;
    });
  }

  private applyPollingFilter() {
    if (this.everything && this._summary.supported.length) {
      this.polling = this._summary.supported.filter((p) => !NOT_LIVE.has(p));
      this.slowCursor = 0;
      return;
    }
    const sup = new Set(this._summary.supported);
    // If discovery failed entirely, poll what was asked rather than nothing.
    this.polling = sup.size > 0 ? this.requested.filter((p) => sup.has(p)) : [...this.requested];
    this.slowCursor = 0;
  }

  /** Add Toyota and custom readings, one module visit per round. */
  setExtras(poller: ExtrasPoller | null) {
    this.extras = poller;
  }

  /** Apply the user's own names, units and formulas to built-in readings. */
  setEdits(edits: Record<number, ReadingEdit>) {
    this.edits = new Map(Object.entries(edits).map(([k, e]) => [Number(k), { ...e, fn: compileFormula(e.formula) }]));
  }

  /** Read only these, as fast as possible (for timing), or null for everything. */
  setFocus(pids: number[] | null) {
    this.focus = pids;
  }

  private publish(s: ReadingSample): ReadingSample {
    const e = this.edits.get(s.pid);
    if (e && s.bytes) {
      const v = e.fn(s.bytes);
      s = { ...s, name: e.name, unit: e.unit, value: v === null ? null : Math.round(v * 1000) / 1000, ok: v !== null, text: undefined, edited: true };
    }
    this.emitter.emit('reading', s);
    return s;
  }

  /** Back-compat: a fixed gap between rounds (default 0: run as fast as the adapter answers). */
  setPollInterval(ms: number) {
    this.opts.roundGapMs = Math.max(0, ms);
  }

  /** One polling round: all fast readings, a few slow ones in rotation, one extra module visit. */
  pollOnce(): Promise<ReadingSample[]> {
    return this.exclusive(() => this.pollRound());
  }

  private async pollRound(): Promise<ReadingSample[]> {
    const fast = this.polling.filter((p) => FAST_TIER.has(p));
    const slow = this.polling.filter((p) => !FAST_TIER.has(p));
    const batch = this.focus ? [...this.focus] : [...fast];
    for (let k = 0; !this.focus && k < Math.min(this.opts.slowPerRound, slow.length); k++) {
      batch.push(slow[(this.slowCursor + k) % slow.length]);
    }
    if (slow.length && !this.focus) this.slowCursor = (this.slowCursor + this.opts.slowPerRound) % slow.length;

    const samples: ReadingSample[] = [];
    let answered = 0;
    let attempted = 0;
    for (const pid of batch) {
      if (this.stopped || this._link.state !== 'live' || this.waiting > 0) break;
      attempted++;
      try {
        const s = await readPid(this.elm, pid);
        if (s.ok) answered++;
        samples.push(this.publish(s));
      } catch {
        /* timeout / transport error: counted below */
      }
    }
    const free = () => this._link.state === 'live' && !this.stopped && this.waiting === 0;
    if (this.extras && !this.focus && free() && Date.now() - this.extrasAt >= this.opts.extrasGapMs) {
      for (const s of await this.extras.next(this.elm)) {
        answered++;
        samples.push(this.publish(s));
      }
      // Counted from the end of the visit, however slow the module was.
      this.extrasAt = Date.now();
    }
    // Battery voltage at the plug comes from the adapter, so every car has it.
    if (this.round++ % 8 === 0 && !this.focus && free() && !this._summary.supported.includes(0x42)) {
      const v = await this.elm.readVoltage();
      if (v !== null) {
        this._summary.voltage = v;
        samples.push(this.publish({ pid: 0x42, name: 'Battery voltage (at the OBD plug)', short: 'VBAT', unit: 'V', value: v, rawHex: `${v}V`, ts: Date.now(), ok: true, source: 'adapter' }));
      }
    }
    if (samples.length) this.emitter.emit('readings', samples);
    // Rounds where nothing answered (adapter unplugged, ignition off, BT stalled).
    if (attempted > 0 && answered === 0) {
      this.emptyRounds++;
      if (this.emptyRounds >= this.opts.deadRounds) {
        // Ignition off or Bluetooth stuck? Only the second needs a new connection.
        if (await this.elm.alive()) this.waitForCar();
        else this.handleLost('No answers from the adapter');
      }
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
      if (this._link.state === 'live' && !this.adapterTouched) await this.pollOnce();
      if (!this.loopTimer || this.stopped) return;
      this.loopTimer = setTimeout(tick, this._link.state === 'live' && !this.adapterTouched ? this.opts.roundGapMs : 250);
    };
    this.loopTimer = setTimeout(tick, 0);
  }

  stopPolling(): void {
    if (this.loopTimer) clearTimeout(this.loopTimer);
    this.loopTimer = null;
  }

  // ----- disconnect detection & reconnect -----

  private handleLost(reason: string) {
    if (this.stopped || (this._link.state !== 'live' && this._link.state !== 'waiting')) return;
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
      this.setLinkFound(await this.initialize(false));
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

  /** Read codes from every known module (plus any found by a full search). */
  async scanModules(
    modules: CarModule[] = LEXUS_MODULES,
    onProgress?: (p: ScanProgress) => void,
    onReport?: (r: ModuleReport) => void,
  ): Promise<ModuleReport[]> {
    return this.exclusive(() => scanModules(this.elm, modules, onProgress, onReport, () => this._link.state === 'live'));
  }

  /** Try every diagnostic address, then read codes from the new ones. */
  async searchAllModules(onProgress?: (p: ScanProgress) => void, onReport?: (r: ModuleReport) => void): Promise<ModuleReport[]> {
    return this.exclusive(async () => {
      const alive = () => this._link.state === 'live';
      const found = await discoverModules(this.elm, LEXUS_MODULES, onProgress, alive);
      return found.length ? scanModules(this.elm, found, undefined, onReport, alive) : [];
    });
  }

  /** Clear the given modules one by one and read each again to check. */
  async clearModules(
    confirmed: boolean,
    reports: ModuleReport[],
    onProgress?: (p: ScanProgress) => void,
    onResult?: (r: ClearReport) => void,
  ): Promise<ClearReport[]> {
    if (!confirmed) throw new Error('Clear not confirmed');
    return this.exclusive(async () => {
      const out: ClearReport[] = [];
      for (const [i, r] of reports.entries()) {
        if (this._link.state !== 'live') break;
        onProgress?.({ done: i, total: reports.length, label: r.module.name });
        const c = await clearModule(this.elm, r, this.opts.settleMs);
        out.push(c);
        onResult?.(c);
      }
      return out;
    });
  }

  /**
   * Send any command, optionally to one module. Requests that change the car
   * need `confirmed`. After an adapter setting (AT/ST) changes, live readings
   * pause until `restoreAdapter`, because the setting may break them.
   */
  async sendCommand(cmd: string, target?: CanTarget, confirmed = false): Promise<ElmResponse> {
    const kind = classifyCommand(cmd);
    if (kind !== 'read' && !confirmed) throw new Error('This command changes something and was not confirmed');
    const go = () => this.elm.send(cmd.trim(), { timeoutMs: 8000 });
    return this.exclusive(async () => {
      const r = target ? await this.elm.withTarget(target, go) : await go();
      if (kind === 'adapter') this.adapterTouched = true;
      return r;
    });
  }

  /** True after a console command changed the adapter: live readings wait for `restoreAdapter`. */
  adapterTouched = false;
  async restoreAdapter(): Promise<void> {
    await this.exclusive(async () => {
      await this.elm.close();
      this.setLinkFound(await this.initialize(true));
      this.adapterTouched = false;
    });
  }

  async readFreezeFrame(): Promise<FreezeFrame | null> {
    return this.exclusive(() => readFreezeFrame(this.elm));
  }

  async readReadiness(): Promise<Readiness | null> {
    return this.exclusive(() => readReadiness(this.elm));
  }

  async selfTest(): Promise<SelfTestResult> {
    return this.exclusive(() => runSelfTest(this.elm));
  }
}

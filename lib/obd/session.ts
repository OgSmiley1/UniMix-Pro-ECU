import { Transport } from '../transport/types';
import { Emitter } from '../util/emitter';
import { Elm327 } from './elm327';
import {
  clearDtcs,
  discoverSupportedPids,
  readCalibrationIds,
  readDtcs,
  readPid,
  readReadiness,
  readVin,
  type Readiness,
  type ReadingSample,
} from './modes';
import { Dtc } from './dtc';
import { scanEcus, COMMON_ECUS, EcuProbeResult, EcuDescriptor } from './scan';

export type SessionPhase =
  | 'idle'
  | 'connecting'
  | 'initializing'
  | 'identifying'
  | 'ready'
  | 'closed'
  | 'error';

export interface SessionSummary {
  phase: SessionPhase;
  protocol: string;
  adapterLabel: string;
  voltage: number;
  vin: string | null;
  cals: { id: string; cvn?: string }[];
  supported: number[];
  phaseMessage: string;
  error?: string;
}

export interface SessionEvents {
  phase: { phase: SessionPhase; message: string };
  reading: ReadingSample;
  readings: ReadingSample[];
  log: { dir: 'tx' | 'rx'; text: string; at: number };
  warning: string;
}

/**
 * High-level garage session that owns the ELM transport, polls PIDs on a
 * configurable loop and exposes safe, labelled operations for reading and
 * clearing DTCs across all responding ECUs.
 *
 * Writes are limited to Mode 04 "clear DTCs" — the only standard OBD-II
 * write — and each one requires explicit confirmation at the caller. No
 * other write is performed here: reflashing, VIN writes or adaptation
 * resets live in profile-specific modules that are off by default.
 */
export class ObdSession {
  private emitter = new Emitter<SessionEvents>();
  readonly elm: Elm327;
  private loop: any = null;
  private polling: number[] = [];
  private pollIntervalMs = 250;
  private _summary: SessionSummary = {
    phase: 'idle',
    protocol: 'unknown',
    adapterLabel: '',
    voltage: 0,
    vin: null,
    cals: [],
    supported: [],
    phaseMessage: '',
  };

  constructor(readonly transport: Transport) {
    this.elm = new Elm327(transport);
    this.elm.onLog((l) => this.emitter.emit('log', l));
  }

  get summary(): SessionSummary {
    return this._summary;
  }

  on<K extends keyof SessionEvents>(e: K, cb: (p: SessionEvents[K]) => void) {
    return this.emitter.on(e, cb);
  }

  private setPhase(phase: SessionPhase, message: string, error?: string) {
    this._summary = { ...this._summary, phase, phaseMessage: message, error };
    this.emitter.emit('phase', { phase, message });
  }

  async start(): Promise<void> {
    this.setPhase('connecting', 'Opening adapter link');
    await this.transport.connect();
    this.setPhase('initializing', 'ELM327 reset and auto-protocol');
    await this.elm.open();
    this._summary.protocol = this.elm.protocol;
    this._summary.adapterLabel = this.elm.adapterId;
    this._summary.voltage = this.elm.voltage;

    this.setPhase('identifying', 'Reading VIN and calibration IDs');
    const vin = await readVin(this.elm).catch(() => null);
    const cals = await readCalibrationIds(this.elm).catch(() => []);
    this._summary.vin = vin;
    this._summary.cals = cals;
    const supported = await discoverSupportedPids(this.elm).catch(() => new Set<number>());
    this._summary.supported = Array.from(supported).sort((a, b) => a - b);

    this.setPhase('ready', `Protocol: ${this.elm.protocol}`);
  }

  async stop(): Promise<void> {
    this.stopPolling();
    try {
      await this.elm.close();
    } catch {}
    try {
      await this.transport.disconnect();
    } catch {}
    this.setPhase('closed', 'Session closed');
  }

  setPollingPids(pids: number[]) {
    this.polling = [...new Set(pids)];
  }
  setPollInterval(ms: number) {
    this.pollIntervalMs = Math.max(50, ms);
    if (this.loop) {
      this.stopPolling();
      this.startPolling();
    }
  }

  startPolling(): void {
    if (this.loop) return;
    const tick = async () => {
      if (!this.loop) return;
      const samples: ReadingSample[] = [];
      for (const pid of this.polling) {
        try {
          const s = await readPid(this.elm, pid);
          samples.push(s);
          this.emitter.emit('reading', s);
        } catch {}
      }
      if (samples.length) this.emitter.emit('readings', samples);
      this.loop = setTimeout(tick, this.pollIntervalMs);
    };
    this.loop = setTimeout(tick, 0);
  }

  stopPolling(): void {
    if (this.loop) clearTimeout(this.loop);
    this.loop = null;
  }

  async readAllDtcs(): Promise<{ stored: Dtc[]; pending: Dtc[]; permanent: Dtc[] }> {
    return readDtcs(this.elm);
  }

  async readReadiness(): Promise<Readiness | null> {
    return readReadiness(this.elm);
  }

  async clearDtcsWithConfirm(confirmed: boolean): Promise<boolean> {
    if (!confirmed) throw new Error('Clear not confirmed');
    this.emitter.emit('warning', 'Issuing Mode 04 — clears emissions DTCs and freeze frame');
    return clearDtcs(this.elm);
  }

  async scanAllEcus(
    onProgress?: (p: { done: number; total: number; current: EcuDescriptor }) => void,
    candidates: EcuDescriptor[] = COMMON_ECUS,
  ): Promise<EcuProbeResult[]> {
    return scanEcus(this.elm, candidates, onProgress);
  }
}

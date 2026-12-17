import {
  ECUCapabilities,
  ECUMetadata,
  ScanReport,
  VehicleInfo,
  TelemetrySample,
  Transport,
} from '@unimix/shared-types';
import { BaseECUAdapter } from '../base/ECUAdapter.interface';
import { ELM327Driver } from './elm327.driver';
import {
  OBD2_PIDS,
  PID_BY_NUMBER,
  PidDefinition,
  STANDARD_BARO_KPA,
  boostPsiFromMap,
} from './pid-definitions';
import { manufacturerFromVin } from '../../utils/vin';
import { runDiagnosticScan } from '../../diagnostics/scan';
import { DtcEntry } from '@unimix/shared-types';

/**
 * Generic OBD-II adapter over an ELM327-compatible transport (Bluetooth LE, USB serial
 * cable, or the built-in simulator). Read-only by design: standard OBD-II exposes live
 * data and trouble codes but not the tune.
 */
export class OBD2Adapter extends BaseECUAdapter {
  readonly family = 'obd2' as const;
  private readonly driver: ELM327Driver;
  private supported = new Set<number>();
  private baroKpa = STANDARD_BARO_KPA;
  private baroAge = 0;

  constructor(
    transport: Transport,
    private readonly deviceId?: string,
  ) {
    super(transport);
    this.driver = new ELM327Driver(transport);
  }

  getCapabilities(): ECUCapabilities {
    return {
      canReadLiveData: true,
      canReadDtc: true,
      canClearDtc: true,
      canScan: true,
      canReadTune: false,
      canWriteTune: false,
      supportedTransports: ['bt-classic', 'ble', 'usb-serial', 'simulator'],
      notes: [
        'Standard OBD-II exposes live data and trouble codes only; it cannot read or write tunes.',
        'Tune read/write needs a supported aftermarket ECU adapter (Haltech, MoTeC, Unichip, A\'PEXi).',
      ],
    };
  }

  async connect(): Promise<void> {
    if (!this.transport.isConnected()) {
      if (!this.deviceId) throw new Error('deviceId is required to connect the transport');
      await this.transport.connect(this.deviceId);
    }
    this.driver.attach();
    await this.setUpAdapter();
    this.connected = true;
  }

  private async setUpAdapter(): Promise<void> {
    await this.driver.initialize();
    this.supported = await this.driver.supportedPids();
    await this.driver.detectFraming();
    await this.driver.enableFastPolling().catch(() => undefined);
    const fastPids = OBD2_PIDS.filter((p) => p.fast && this.supported.has(p.pid)).map((p) => p.pid);
    this.calibration = await this.driver.calibrate(fastPids, this.pidSizes).catch(() => undefined);
  }

  /**
   * Re-apply our adapter settings. Needed after the WiFi bridge: the other app may have reset
   * the adapter or changed echo, spaces, headers or protocol, which would break our parsing.
   */
  async reinitialize(): Promise<void> {
    this.driver.setPaused(null);
    await this.setUpAdapter();
  }

  async detect(): Promise<boolean> {
    try {
      await this.connect();
      return this.supported.size > 0;
    } catch {
      return false;
    }
  }

  async disconnect(): Promise<void> {
    this.driver.detach();
    await super.disconnect();
  }

  async readMetadata(): Promise<ECUMetadata> {
    let vin: string | undefined;
    try {
      vin = await this.driver.readVin();
    } catch {
      vin = undefined;
    }
    const protocol = await this.driver.describeProtocol();
    const supportedParameters = Array.from(this.supported)
      .sort((a, b) => a - b)
      .map((pid) => {
        const def = PID_BY_NUMBER.get(pid);
        return def ? `${pid.toString(16).toUpperCase().padStart(2, '0')}:${def.key}` : `${pid.toString(16).toUpperCase().padStart(2, '0')}`;
      });
    return {
      identity: {
        family: 'obd2',
        name: 'Generic OBD-II (ELM327)',
        vin,
        manufacturer: vin ? manufacturerFromVin(vin) : undefined,
        protocol,
      },
      capabilities: this.getCapabilities(),
      supportedParameters,
    };
  }

  private readonly pidSizes = new Map(OBD2_PIDS.map((p) => [p.pid, p.bytes] as [number, number]));
  calibration?: { multiPid: boolean; singleMs: number; multiMs: number };
  private slowCursor = 0;
  private lastSlow: Record<string, number> = {};

  /**
   * One live cycle: every "fast" reading (rpm, speed, throttle, airflow, timing, load,
   * air/fuel) plus two of the slower ones in rotation. Slow values carry over between cycles,
   * so the screen stays full while the fast values update several times a second.
   */
  async readTelemetry(): Promise<TelemetrySample> {
    if (this.driver.paused) throw new Error(this.driver.paused);
    const started = Date.now();
    const sample: TelemetrySample = { timestamp: started };
    const live = OBD2_PIDS.filter((p) => this.supported.has(p.pid) && p.key !== 'baroKpa' && !p.scanOnly);
    const fast = live.filter((p) => p.fast);
    const slow = live.filter((p) => !p.fast);

    // Barometric pressure barely changes; refresh it every 30 s at most.
    if (this.supported.has(0x33) && Date.now() - this.baroAge > 30_000) {
      try {
        this.baroKpa = (await this.readDefinition(PID_BY_NUMBER.get(0x33) as PidDefinition)) ?? this.baroKpa;
        this.baroAge = Date.now();
      } catch {
        /* keep previous value */
      }
    }

    const batch = [...fast];
    for (let k = 0; k < Math.min(2, slow.length); k++) {
      batch.push(slow[(this.slowCursor + k) % slow.length]);
    }
    this.slowCursor = slow.length ? (this.slowCursor + 2) % slow.length : 0;

    const raw = await this.driver.readPids(batch.map((d) => d.pid), this.pidSizes);
    for (const def of batch) {
      const data = raw.get(def.pid);
      if (!data || data.length < def.bytes) continue; // a missing PID must not break the sample
      const value = def.decode(data);
      (sample as unknown as Record<string, number>)[def.key] = value;
      if (!def.fast) this.lastSlow[def.key] = value;
    }
    for (const [k, v] of Object.entries(this.lastSlow)) {
      if ((sample as unknown as Record<string, number | undefined>)[k] === undefined) (sample as unknown as Record<string, number>)[k] = v;
    }
    if (sample.mapKpa !== undefined) {
      sample.boostPsi = Math.round(boostPsiFromMap(sample.mapKpa, this.baroKpa) * 10) / 10;
    }
    sample.cycleMs = Date.now() - started;
    return sample;
  }

  /** True when the adapter accepted engine-only addressing (fast live data). */
  get fastPolling(): boolean {
    return this.driver.fastPolling;
  }

  /** Short description of the live-data method in use, for the app. */
  get pollingMode(): string {
    const parts = [this.driver.fastPolling ? 'engine-only' : 'broadcast', this.driver.multiPid ? 'multi-PID' : 'single-PID'];
    return parts.join(', ');
  }

  private async readDefinition(def: PidDefinition): Promise<number | undefined> {
    const data = await this.driver.queryPid(0x01, def.pid);
    if (data.length < def.bytes) return undefined;
    return def.decode(data);
  }

  async readDtcs(): Promise<DtcEntry[]> {
    return this.driver.readDtcs();
  }

  async readPendingDtcs(): Promise<DtcEntry[]> {
    return this.driver.readPendingDtcs();
  }

  async runScan(opts: {
    scanId: string;
    vehicle?: VehicleInfo;
    deep?: boolean;
    onProgress?: (message: string, fraction: number) => void;
  }): Promise<ScanReport> {
    const report = await runDiagnosticScan(this.driver, {
      scanId: opts.scanId,
      vehicle: opts.vehicle,
      deep: opts.deep,
      onProgress: opts.onProgress,
      adapterLabel: `Generic OBD-II (ELM327) via ${this.transport.kind}`,
    });
    // The scan may have switched protocol; refresh what we think the ECU supports.
    if (report.supportedPids.length > 0) this.supported = new Set(report.supportedPids);
    return report;
  }

  /**
   * Mode 04. This method only performs the request; confirmation and "export first" are
   * enforced by the session layer so that every route into it is gated the same way.
   * Verifies afterwards with Mode 03, as the standalone app did.
   */
  async clearDtcs(): Promise<{ response: string; remaining: DtcEntry[] }> {
    const response = await this.driver.clearDtcs();
    let remaining: DtcEntry[] = [];
    try {
      remaining = await this.driver.readDtcs();
    } catch {
      /* some ECUs go quiet right after a clear; absence of codes is not an error */
    }
    return { response, remaining };
  }

  /**
   * Pause or resume direct ELM327 commands. The WiFi bridge turns this on so that the
   * bridged client and this app never talk to the adapter at the same time.
   */
  setExclusive(reason: string | null): void {
    this.driver.setPaused(reason);
  }

  /** Any read-only request (whitelisted services only), e.g. "0902" or "22F190". */
  sendReadOnly(request: string, timeoutMs?: number): Promise<string[]> {
    return this.driver.sendReadOnly(request, timeoutMs);
  }

  /** Read-only probe of one diagnostic address (CAN), e.g. 0x7B0. */
  probeModule(requestId: number): Promise<import('@unimix/shared-types').ModuleProbe> {
    return this.driver.probeModule(requestId);
  }

  /** Direct access for advanced tools (car bridge). */
  get elm(): ELM327Driver {
    return this.driver;
  }
}

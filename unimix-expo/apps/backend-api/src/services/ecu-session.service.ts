import { randomUUID } from 'crypto';
import {
  DiagnosticTroubleCode,
  DiscoveredDevice,
  ECUCapabilities,
  ECUFamily,
  ECUMetadata,
  EngineProfile,
  TelemetrySample,
  Transport,
  TransportKind,
  TuneData,
  TuneParameters,
  TuneSimulationResult,
  TuneSnapshot,
  ValidationResult,
  BridgeStatus,
  ClearDtcResult,
  ScanReport,
  VehicleInfo,
} from '@unimix/shared-types';
import {
  ClearGateError,
  ECUAdapter,
  ElmBridge,
  OBD2Adapter,
  ScanStore,
  TcpServerLike,
  postToRelay,
  toRelayJson,
  SUPPORTED_FAMILIES,
  SerialTransport,
  SimulatedELM327Transport,
  SimulatorOptions,
  UnsupportedOperationError,
  createAdapter,
  describeChanges,
  validateTune,
} from '@unimix/ecu-core';
import * as net from 'net';
import { createNodeSerialProvider } from '../transport/node-serial';
import { HttpError } from '../utils/http-error';
import { AuditLogService } from './audit-log.service';
import { ProfileResolutionService } from './profile-resolution.service';

interface Session {
  id: string;
  family: ECUFamily;
  transport: Transport;
  adapter: ECUAdapter;
  deviceId: string;
  connectedAt: number;
  snapshots: TuneSnapshot[];
  stops: Set<() => void>;
  scans: ScanStore;
  bridge?: ElmBridge;
}

export interface ConnectRequest {
  transport: TransportKind;
  deviceId?: string;
  family?: ECUFamily;
  baudRate?: number;
  simulator?: SimulatorOptions;
}

export interface ConnectResult {
  sessionId: string;
  metadata: ECUMetadata;
  profileCandidates: EngineProfile[];
}

export class ECUSessionService {
  private readonly sessions = new Map<string, Session>();

  constructor(
    private readonly profiles: ProfileResolutionService,
    private readonly audit: AuditLogService,
  ) {}

  listFamilies(): typeof SUPPORTED_FAMILIES {
    return SUPPORTED_FAMILIES;
  }

  availableTransports(): Array<{ kind: TransportKind; available: boolean; note?: string }> {
    return [
      { kind: 'simulator', available: process.env.ENABLE_SIMULATOR !== 'false' },
      {
        kind: 'usb-serial',
        available: createNodeSerialProvider() !== null,
        note: 'Needs the optional "serialport" package (pnpm add serialport in apps/backend-api).',
      },
      {
        kind: 'bt-classic',
        available: false,
        note: 'Classic Bluetooth (SPP) adapters connect from the Android phone app. The backend sees USB/serial and the simulator.',
      },
      {
        kind: 'ble',
        available: false,
        note: 'Bluetooth LE connects from the phone app (the phone owns the dongle). The backend only sees USB/serial and the simulator.',
      },
    ];
  }

  private makeTransport(kind: TransportKind, baudRate?: number, sim?: SimulatorOptions): Transport {
    if (kind === 'simulator') {
      if (process.env.ENABLE_SIMULATOR === 'false') throw new HttpError(403, 'Simulator is disabled');
      return new SimulatedELM327Transport(sim);
    }
    if (kind === 'usb-serial') {
      const provider = createNodeSerialProvider();
      if (!provider) throw new HttpError(501, 'USB serial support needs the optional "serialport" package');
      return new SerialTransport(provider, { baudRate });
    }
    if (kind === 'ble' || kind === 'bt-classic') {
      throw new HttpError(400, 'Bluetooth sessions run on the phone; use the mobile app, or the simulator/USB here');
    }
    throw new HttpError(400, `Unsupported transport "${kind}"`);
  }

  async discover(kind: TransportKind): Promise<DiscoveredDevice[]> {
    const transport = this.makeTransport(kind);
    return transport.discover();
  }

  async connect(req: ConnectRequest): Promise<ConnectResult> {
    const family = req.family ?? 'obd2';
    const transport = this.makeTransport(req.transport, req.baudRate, req.simulator);
    let deviceId = req.deviceId;
    if (!deviceId) {
      const found = await transport.discover();
      if (found.length === 0) throw new HttpError(404, 'No devices found for this transport');
      deviceId = found[0].id;
    }
    const adapter = createAdapter(family, transport, deviceId);
    await adapter.connect();
    const metadata = await adapter.readMetadata();
    const session: Session = {
      id: randomUUID(),
      family,
      transport,
      adapter,
      deviceId,
      connectedAt: Date.now(),
      snapshots: [],
      stops: new Set(),
      scans: new ScanStore(),
    };
    this.sessions.set(session.id, session);
    this.audit.record({ action: 'ecu.connect', sessionId: session.id, detail: { family, transport: req.transport, deviceId } });
    const vin = metadata.identity.vin;
    return {
      sessionId: session.id,
      metadata,
      profileCandidates: vin ? this.profiles.matchVin(vin) : [],
    };
  }

  private get(sessionId: string): Session {
    const s = this.sessions.get(sessionId);
    if (!s) throw new HttpError(404, `Unknown session "${sessionId}"`);
    return s;
  }

  getCapabilities(sessionId: string): ECUCapabilities {
    return this.get(sessionId).adapter.getCapabilities();
  }

  readMetadata(sessionId: string): Promise<ECUMetadata> {
    return this.get(sessionId).adapter.readMetadata();
  }

  readTelemetry(sessionId: string): Promise<TelemetrySample> {
    return this.get(sessionId).adapter.readTelemetry();
  }

  readDtcs(sessionId: string): Promise<DiagnosticTroubleCode[]> {
    return this.get(sessionId).adapter.readDtcs();
  }

  startTelemetryStream(
    sessionId: string,
    intervalMs: number,
    onSample: (s: TelemetrySample) => void,
    onError: (e: Error) => void,
  ): () => void {
    const session = this.get(sessionId);
    const stop = session.adapter.streamTelemetry(onSample, onError, intervalMs);
    const wrapped = (): void => {
      stop();
      session.stops.delete(wrapped);
    };
    session.stops.add(wrapped);
    return wrapped;
  }

  async disconnect(sessionId: string): Promise<void> {
    const session = this.get(sessionId);
    session.stops.forEach((stop) => stop());
    if (session.bridge?.running) await session.bridge.stop().catch(() => undefined);
    await session.adapter.disconnect();
    this.sessions.delete(sessionId);
    this.audit.record({ action: 'ecu.disconnect', sessionId });
  }

  async disconnectAll(): Promise<void> {
    await Promise.all(Array.from(this.sessions.keys()).map((id) => this.disconnect(id).catch(() => undefined)));
  }

  // ----- Diagnostic scan, export, clear, relay -----

  private obd(session: Session): OBD2Adapter & Required<Pick<OBD2Adapter, 'runScan' | 'clearDtcs'>> {
    const a = session.adapter;
    if (!a.getCapabilities().canScan || !a.runScan || !a.clearDtcs) {
      throw new UnsupportedOperationError(`This ECU adapter (${session.family}) does not support diagnostic scans.`);
    }
    return a as OBD2Adapter & Required<Pick<OBD2Adapter, 'runScan' | 'clearDtcs'>>;
  }

  async runScan(sessionId: string, vehicle?: VehicleInfo, deep = false): Promise<ScanReport> {
    const session = this.get(sessionId);
    if (session.bridge?.running) throw new HttpError(409, 'Stop the WiFi bridge before running a scan');
    const adapter = this.obd(session);
    const report = await adapter.runScan({ scanId: randomUUID(), vehicle, deep });
    session.scans.add(report);
    this.audit.record({
      action: 'diag.scan',
      sessionId,
      detail: { scanId: report.scanId, deep, stored: report.storedDtcs.length, pending: report.pendingDtcs.length, status: report.diagnosis?.status },
    });
    return report;
  }

  /** Returns the scan and records that it was exported (this unlocks clearing). */
  exportScan(sessionId: string, scanId: string): ScanReport {
    const session = this.get(sessionId);
    const stored = session.scans.get(scanId);
    if (!stored) throw new HttpError(404, `Unknown scan "${scanId}"`);
    session.scans.markExported(scanId, 'download');
    this.audit.record({ action: 'diag.export', sessionId, detail: { scanId } });
    return stored.report;
  }

  /**
   * Relays a scan to a user-supplied endpoint. The token comes from the request body, is
   * used for this single call, and is never stored, logged or audited.
   */
  async relayScan(sessionId: string, scanId: string, endpoint: string, token: string): Promise<{ ok: boolean; status: number; body: string }> {
    const session = this.get(sessionId);
    const stored = session.scans.get(scanId);
    if (!stored) throw new HttpError(404, `Unknown scan "${scanId}"`);
    let host: string;
    try {
      host = new URL(endpoint).host;
    } catch {
      throw new HttpError(400, 'endpoint must be a valid http(s) URL');
    }
    let result;
    try {
      result = await postToRelay(endpoint, token, stored.report);
    } catch (e) {
      throw new HttpError(400, e instanceof Error ? e.message : 'Relay failed');
    }
    if (result.ok) session.scans.markExported(scanId, 'relay');
    this.audit.record({ action: 'diag.relay', sessionId, detail: { scanId, host, ok: result.ok, status: result.status } });
    return result;
  }

  previewRelayJson(sessionId: string, scanId: string): Record<string, unknown> {
    const stored = this.get(sessionId).scans.get(scanId);
    if (!stored) throw new HttpError(404, `Unknown scan "${scanId}"`);
    return toRelayJson(stored.report);
  }

  async clearDtcs(sessionId: string, confirmed: boolean, scanId: string): Promise<ClearDtcResult> {
    const session = this.get(sessionId);
    if (session.bridge?.running) throw new HttpError(409, 'Stop the WiFi bridge before clearing codes');
    const adapter = this.obd(session);
    try {
      session.scans.assertClearAllowed({ confirmed, scanId });
    } catch (e) {
      if (e instanceof ClearGateError) {
        this.audit.record({ action: 'diag.clear.refused', sessionId, detail: { reason: e.kind, scanId } });
        throw new HttpError(e.kind === 'not-confirmed' ? 400 : 409, e.message);
      }
      throw e;
    }
    this.audit.record({ action: 'diag.clear.start', sessionId, detail: { scanId } });
    let out;
    try {
      out = await adapter.clearDtcs();
    } catch (e) {
      this.audit.record({ action: 'diag.clear.failed', sessionId, detail: { scanId, error: String(e) } });
      throw e;
    }
    session.scans.consume(scanId);
    this.audit.record({ action: 'diag.clear.ok', sessionId, detail: { scanId, remaining: out.remaining.length } });
    return { response: out.response, remainingStored: out.remaining };
  }

  // ----- WiFi bridge (raw ELM327 over TCP) -----

  async startBridge(sessionId: string, port?: number): Promise<BridgeStatus> {
    const session = this.get(sessionId);
    if (!(session.adapter instanceof OBD2Adapter)) throw new UnsupportedOperationError('The bridge needs an OBD-II (ELM327) session.');
    if (session.bridge?.running) return session.bridge.status();
    const obd = session.adapter;
    const bridge = new ElmBridge(session.transport, () => net.createServer() as unknown as TcpServerLike, {
      port,
      onError: () => undefined,
    });
    // Pause our own commands first so the bridged client owns the adapter exclusively.
    obd.setExclusive('The WiFi bridge is active; stop it to use direct commands');
    session.stops.forEach((stop) => stop());
    try {
      const status = await bridge.start();
      session.bridge = bridge;
      this.audit.record({ action: 'bridge.start', sessionId, detail: { port: status.port } });
      return status;
    } catch (e) {
      obd.setExclusive(null);
      throw new HttpError(500, e instanceof Error ? e.message : 'Bridge failed to start');
    }
  }

  async stopBridge(sessionId: string): Promise<BridgeStatus> {
    const session = this.get(sessionId);
    const bridge = session.bridge;
    if (!bridge) return { running: false, clients: [], bytesIn: 0, bytesOut: 0 };
    const status = await bridge.stop();
    session.bridge = undefined;
    if (session.adapter instanceof OBD2Adapter) {
      const obd = session.adapter;
      await obd.reinitialize().catch(() => obd.setExclusive(null));
    }
    this.audit.record({ action: 'bridge.stop', sessionId, detail: { bytesIn: status.bytesIn, bytesOut: status.bytesOut } });
    return status;
  }

  bridgeStatus(sessionId: string): BridgeStatus {
    return this.get(sessionId).bridge?.status() ?? { running: false, clients: [], bytesIn: 0, bytesOut: 0 };
  }

  // ----- Tune pipeline -----

  /** Pure check against a profile; needs no ECU session. */
  validate(profileId: string, parameters: TuneParameters): ValidationResult {
    return validateTune(parameters, this.profiles.get(profileId));
  }

  async readTune(sessionId: string): Promise<TuneData> {
    const tune = await this.get(sessionId).adapter.readTuneData();
    this.audit.record({ action: 'tune.read', sessionId });
    return tune;
  }

  async simulate(sessionId: string, profileId: string, parameters: TuneParameters): Promise<TuneSimulationResult> {
    const session = this.get(sessionId);
    const validation = validateTune(parameters, this.profiles.get(profileId));
    let changes: string[] = [];
    try {
      const current = await session.adapter.readTuneData();
      changes = describeChanges(current.parameters, parameters);
    } catch (err) {
      if (!(err instanceof UnsupportedOperationError)) throw err;
      changes = ['Current tune cannot be read from this ECU, so no diff is available.'];
    }
    this.audit.record({ action: 'tune.simulate', sessionId, detail: { profileId, ok: validation.ok } });
    return { validation, changes };
  }

  async writeTune(
    sessionId: string,
    profileId: string,
    parameters: TuneParameters,
    confirmed: boolean,
    reason?: string,
  ): Promise<{ snapshotId: string }> {
    if (confirmed !== true) throw new HttpError(400, 'Writing a tune requires "confirmed": true');
    const session = this.get(sessionId);
    const caps = session.adapter.getCapabilities();
    if (!caps.canWriteTune || !session.adapter.writeTuneData) {
      throw new UnsupportedOperationError(`This ECU adapter (${session.family}) cannot write tunes.`);
    }
    const validation = validateTune(parameters, this.profiles.get(profileId));
    if (!validation.ok) throw new HttpError(422, 'Tune failed safety validation', validation);

    const current = await session.adapter.readTuneData();
    const snapshot: TuneSnapshot = { id: randomUUID(), sessionId, takenAt: Date.now(), tune: current };
    session.snapshots.push(snapshot);
    this.audit.record({ action: 'tune.write.start', sessionId, detail: { profileId, snapshotId: snapshot.id, reason } });
    try {
      await session.adapter.writeTuneData({ ecuFamily: session.family, readAt: Date.now(), parameters });
    } catch (err) {
      this.audit.record({ action: 'tune.write.failed', sessionId, detail: { error: String(err), snapshotId: snapshot.id } });
      throw err;
    }
    this.audit.record({ action: 'tune.write.ok', sessionId, detail: { snapshotId: snapshot.id } });
    return { snapshotId: snapshot.id };
  }

  listSnapshots(sessionId: string): TuneSnapshot[] {
    return this.get(sessionId).snapshots;
  }

  async rollback(sessionId: string, snapshotId: string): Promise<void> {
    const session = this.get(sessionId);
    const snapshot = session.snapshots.find((s) => s.id === snapshotId);
    if (!snapshot) throw new HttpError(404, `Unknown snapshot "${snapshotId}"`);
    if (!session.adapter.writeTuneData) throw new UnsupportedOperationError('This ECU adapter cannot write tunes.');
    await session.adapter.writeTuneData(snapshot.tune);
    this.audit.record({ action: 'tune.rollback', sessionId, detail: { snapshotId } });
  }
}

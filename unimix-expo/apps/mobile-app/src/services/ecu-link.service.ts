import { PermissionsAndroid, Platform } from 'react-native';
import { BleManager } from 'react-native-ble-plx';
import RNBluetoothClassic from 'react-native-bluetooth-classic';
import TcpSocket from 'react-native-tcp-socket';
import { io, Socket } from 'socket.io-client';
import type {
  BridgeStatus,
  ClearDtcResult,
  DiagnosticTroubleCode,
  DiscoveredDevice,
  ECUCapabilities,
  ECUMetadata,
  EngineProfile,
  ScanReport,
  TelemetrySample,
  Transport,
  TransportKind,
  TuneData,
  VehicleInfo,
} from '@unimix/shared-types';
import {
  BLETransport,
  ClassicBluetoothTransport,
  ClearGateError,
  HealthCheckResult,
  analyzeScan,
  buildFixPlan,
  healthScore,
  runHealthCheck,
  verdictOf,
  ElmBridge,
  OBD2Adapter,
  ScanStore,
  formatReportText,
  postToRelay,
} from '@unimix/ecu-core';
import type { BleManagerLike, ClassicBtManagerLike, TcpServerLike } from '@unimix/ecu-core';
import { ApiService } from './api.service';
import { startKeepAlive, stopKeepAlive } from '../../modules/unimix-native';

export interface RelayOutcome {
  ok: boolean;
  status: number;
  body: string;
}

/**
 * One active connection to an ECU, either:
 *  - "bt-classic": the phone talks to a paired Bluetooth (SPP) ELM327 directly (Android),
 *  - "ble": the phone talks to a Bluetooth LE ELM327 directly (Android and iOS),
 *  - "backend": the backend API owns the link (USB serial or the built-in simulator).
 * Screens only use this interface and don't care which one is behind it.
 */
export interface EcuLink {
  readonly kind: 'bt-classic' | 'ble' | 'backend';
  readonly label: string;
  readonly metadata: ECUMetadata;
  readonly capabilities: ECUCapabilities;
  readonly profileCandidates: EngineProfile[];
  /** Present for backend links; needed for tune endpoints. */
  readonly sessionId?: string;
  /** How live data is being read (e.g. "engine-only, single-PID"). */
  pollingMode(): string;
  subscribeTelemetry(
    onSample: (s: TelemetrySample) => void,
    onError: (message: string) => void,
    intervalMs?: number,
  ): () => void;
  readDtcs(): Promise<DiagnosticTroubleCode[]>;
  readTune(): Promise<TuneData>;

  /** Full diagnostic scan. `vehicle` is whatever the user typed; it is never guessed. */
  runScan(vehicle?: VehicleInfo, deep?: boolean): Promise<ScanReport>;
  /** One-tap check: scan + idle test + verdict + fix plan. */
  healthCheck(onProgress?: (message: string, fraction: number) => void): Promise<HealthCheckResult>;
  /** Plain-language report for sharing with a mechanic. */
  scanText(scanId: string): Promise<string>;
  /** Returns the scan as pretty JSON for the share sheet. Call markExported() once it was shared. */
  scanJson(scanId: string): Promise<string>;
  markExported(scanId: string): Promise<void>;
  /** The token is used for this one request and never stored. */
  relayScan(scanId: string, endpoint: string, token: string): Promise<RelayOutcome>;
  /** Mode 04. Refused unless confirmed AND the scan was exported/relayed first. */
  clearDtcs(scanId: string, confirmed: boolean): Promise<ClearDtcResult>;

  /** Raw ELM327-over-TCP bridge (unauthenticated). */
  startBridge(port?: number): Promise<BridgeStatus>;
  stopBridge(): Promise<BridgeStatus>;
  bridgeStatus(): Promise<BridgeStatus>;
  /** Connect to our own bridge from this phone and send ATI: proves the bridge answers. */
  selfTestBridge(port: number): Promise<string>;

  disconnect(): Promise<void>;
}

const IDLE_BRIDGE: BridgeStatus = { running: false, clients: [], bytesIn: 0, bytesOut: 0 };

let bleManager: BleManager | null = null;
const manager = (): BleManager => {
  if (!bleManager) bleManager = new BleManager();
  return bleManager;
};

async function ensureBluetoothPermissions(): Promise<void> {
  if (Platform.OS !== 'android') return;
  const api = Number(Platform.Version);
  const wanted =
    api >= 31
      ? [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT]
      : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
  const result = await PermissionsAndroid.requestMultiple(wanted);
  if (Object.values(result).some((r) => r !== PermissionsAndroid.RESULTS.GRANTED)) {
    throw new Error('Bluetooth permission was denied');
  }
}

const classicManager = (): ClassicBtManagerLike => RNBluetoothClassic as unknown as ClassicBtManagerLike;

export async function scanBle(timeoutMs = 6000): Promise<DiscoveredDevice[]> {
  await ensureBluetoothPermissions();
  return new BLETransport(manager() as unknown as BleManagerLike).discover(timeoutMs);
}

/** Classic Bluetooth only lists devices already paired in Android settings. */
export async function scanClassic(): Promise<DiscoveredDevice[]> {
  if (Platform.OS !== 'android') {
    throw new Error('Classic Bluetooth OBD adapters are Android-only. On iPhone use a BLE adapter.');
  }
  await ensureBluetoothPermissions();
  return new ClassicBluetoothTransport(classicManager()).discover();
}

/** Builds the link used for BOTH classic and BLE: ecu-core runs on the phone itself. */
async function connectLocal(
  kind: 'bt-classic' | 'ble',
  transport: Transport,
  device: DiscoveredDevice,
  api?: ApiService,
): Promise<EcuLink> {
  await ensureBluetoothPermissions();
  const adapter = new OBD2Adapter(transport, device.id);
  await adapter.connect();
  const metadata = await adapter.readMetadata();
  let profileCandidates: EngineProfile[] = [];
  if (api && metadata.identity.vin) {
    // Profiles live on the backend; matching is optional and must not block the connection.
    profileCandidates = await api.matchVin(metadata.identity.vin).catch(() => []);
  }

  const scans = new ScanStore();
  let bridge: ElmBridge | null = null;

  const requireScan = (scanId: string): ScanReport => {
    const s = scans.get(scanId);
    if (!s) throw new Error('Unknown scan. Run a new scan first.');
    return s.report;
  };

  return {
    kind,
    label: device.name,
    metadata,
    capabilities: adapter.getCapabilities(),
    profileCandidates,
    pollingMode: () => adapter.pollingMode,
    subscribeTelemetry: (onSample, onError, intervalMs = 0) =>
      adapter.streamTelemetry(onSample, (e) => onError(e.message), intervalMs),
    readDtcs: () => adapter.readDtcs(),
    readTune: () => adapter.readTuneData(),

    runScan: async (vehicle, deep) => {
      if (bridge?.running) throw new Error('Stop the WiFi bridge before scanning');
      const scanId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const report = await adapter.runScan({ scanId, vehicle, deep });
      scans.add(report);
      return report;
    },
    healthCheck: async (onProgress) => {
      if (bridge?.running) throw new Error('Stop the WiFi bridge before checking the car');
      const scanId = `hc-${Date.now().toString(36)}`;
      const result = await runHealthCheck(adapter, { scanId, idleSeconds: 20, onProgress });
      scans.add(result.report);
      return result;
    },
    scanJson: async (scanId) => JSON.stringify(requireScan(scanId), null, 2),
    scanText: async (scanId) => formatReportText(requireScan(scanId)),
    markExported: async (scanId) => scans.markExported(scanId, 'download'),
    relayScan: async (scanId, endpoint, token) => {
      const result = await postToRelay(endpoint, token, requireScan(scanId));
      if (result.ok) scans.markExported(scanId, 'relay');
      return result;
    },
    clearDtcs: async (scanId, confirmed) => {
      if (bridge?.running) throw new Error('Stop the WiFi bridge before clearing codes');
      try {
        scans.assertClearAllowed({ confirmed, scanId });
      } catch (e) {
        if (e instanceof ClearGateError) throw new Error(e.message);
        throw e;
      }
      const out = await adapter.clearDtcs();
      scans.consume(scanId);
      return { response: out.response, remainingStored: out.remaining };
    },

    startBridge: async (port) => {
      if (bridge?.running) return bridge.status();
      const b = new ElmBridge(transport, () => TcpSocket.createServer() as unknown as TcpServerLike, { port });
      // Pause our own commands first so the bridged client owns the adapter exclusively.
      adapter.setExclusive('The WiFi bridge is active. Stop it to use the app directly.');
      try {
        const status = await b.start();
        bridge = b;
        // Keep the app and its Bluetooth link alive while the user switches to another app.
        await startKeepAlive('UniMix WiFi bridge running', `Port ${status.port}: the car is shared on this network. Tap to stop it.`);
        return status;
      } catch (e) {
        adapter.setExclusive(null);
        throw e;
      }
    },
    stopBridge: async () => {
      if (!bridge) return IDLE_BRIDGE;
      const status = await bridge.stop();
      bridge = null;
      await stopKeepAlive();
      // The other app may have changed the adapter's settings: set everything up again.
      await adapter.reinitialize().catch(() => adapter.setExclusive(null));
      return status;
    },
    selfTestBridge: (port) =>
      new Promise<string>((resolve, reject) => {
        let got = '';
        const timer = setTimeout(() => {
          sock.destroy();
          reject(new Error(got ? `Partial reply: ${got}` : 'No reply within 4 s: the bridge is not answering.'));
        }, 4000);
        const sock = TcpSocket.createConnection({ host: '127.0.0.1', port }, () => sock.write('ATI\r'));
        sock.on('data', (d: unknown) => {
          got += typeof d === 'string' ? d : String.fromCharCode(...Array.from(d as Uint8Array));
          if (got.includes('>')) {
            clearTimeout(timer);
            sock.destroy();
            resolve(got.replace(/[\r>]+/g, ' ').trim());
          }
        });
        sock.on('error', (e: Error) => {
          clearTimeout(timer);
          reject(e);
        });
      }),
    bridgeStatus: async () => bridge?.status() ?? IDLE_BRIDGE,

    disconnect: async () => {
      if (bridge?.running) await bridge.stop().catch(() => undefined);
      await stopKeepAlive();
      bridge = null;
      adapter.setExclusive(null);
      await adapter.disconnect();
    },
  };
}

export const connectClassic = (device: DiscoveredDevice, api?: ApiService): Promise<EcuLink> =>
  connectLocal('bt-classic', new ClassicBluetoothTransport(classicManager()), device, api);

export const connectBle = (device: DiscoveredDevice, api?: ApiService): Promise<EcuLink> =>
  connectLocal('ble', new BLETransport(manager() as unknown as BleManagerLike), device, api);

export async function connectBackend(
  api: ApiService,
  transport: TransportKind,
  device?: DiscoveredDevice,
): Promise<EcuLink> {
  const res = await api.connect(transport, device?.id);
  const sessionId = res.sessionId;
  const capabilities = await api.capabilities(sessionId);
  return {
    kind: 'backend',
    label: device?.name ?? transport,
    metadata: res.metadata,
    capabilities,
    profileCandidates: res.profileCandidates,
    sessionId,
    pollingMode: () => 'via backend',
    subscribeTelemetry: (onSample, onError, intervalMs = 100) => {
      const socket: Socket = io(api.baseUrl, { auth: api.socketAuth, transports: ['websocket'] });
      socket.on('connect', () => socket.emit('telemetry:start', { sessionId, intervalMs }));
      socket.on('telemetry:sample', (m: { sample: TelemetrySample }) => onSample(m.sample));
      socket.on('telemetry:error', (m: { message: string }) => onError(m.message));
      socket.on('connect_error', (e: Error) => onError(e.message));
      return () => {
        socket.emit('telemetry:stop');
        socket.disconnect();
      };
    },
    readDtcs: () => api.dtc(sessionId),
    readTune: () => api.readTune(sessionId),

    runScan: (vehicle, deep) => api.runScan(sessionId, vehicle, deep),
    healthCheck: async (onProgress) => {
      onProgress?.('Scanning through the backend', 0.3);
      const report = await api.runScan(sessionId);
      const diagnosis = report.diagnosis ?? analyzeScan(report);
      const score = healthScore(diagnosis) ?? { score: 0, grade: 'Critical' as const };
      onProgress?.('Done', 1);
      return { report, score, ...verdictOf(diagnosis, score), fixes: buildFixPlan(diagnosis, report.storedDtcs.length + report.pendingDtcs.length > 0) };
    },
    // On the backend the GET itself records the export, so the extra mark is a no-op.
    scanJson: async (scanId) => JSON.stringify(await api.exportScan(sessionId, scanId), null, 2),
    scanText: async (scanId) => formatReportText(await api.exportScan(sessionId, scanId)),
    markExported: async () => undefined,
    relayScan: (scanId, endpoint, token) => api.relayScan(sessionId, scanId, endpoint, token),
    clearDtcs: (scanId, confirmed) => api.clearDtcs(sessionId, scanId, confirmed),

    startBridge: (port) => api.startBridge(sessionId, port),
    stopBridge: () => api.stopBridge(sessionId),
    bridgeStatus: () => api.bridgeStatus(sessionId),
    selfTestBridge: async () => 'The bridge runs on the backend computer for this connection; test it from that machine.',

    disconnect: () => api.disconnect(sessionId),
  };
}

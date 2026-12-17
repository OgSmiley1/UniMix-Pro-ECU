import type {
  BridgeStatus,
  ClearDtcResult,
  ScanReport,
  VehicleInfo,
  DiagnosticTroubleCode,
  DiscoveredDevice,
  ECUCapabilities,
  ECUFamily,
  ECUMetadata,
  EngineProfile,
  TelemetrySample,
  TransportKind,
  TuneData,
  TuneParameters,
  TuneSimulationResult,
  ValidationResult,
} from '@unimix/shared-types';

export interface ConnectResponse {
  sessionId: string;
  metadata: ECUMetadata;
  profileCandidates: EngineProfile[];
}

export interface FamiliesResponse {
  families: Array<{ family: ECUFamily; name: string; status: 'available' | 'planned' }>;
  transports: Array<{ kind: TransportKind; available: boolean; note?: string }>;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export class ApiService {
  constructor(
    public baseUrl: string = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:4000',
    private readonly apiKey: string = process.env.EXPO_PUBLIC_API_KEY ?? '',
  ) {}

  get socketAuth(): { apiKey: string } | undefined {
    return this.apiKey ? { apiKey: this.apiKey } : undefined;
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (this.apiKey) headers['x-api-key'] = this.apiKey;
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    if (!res.ok) throw new ApiError(res.status, json?.error ?? `HTTP ${res.status}`, json?.details);
    return json as T;
  }

  health = (): Promise<{ status: string; profiles: number }> => this.request('GET', '/health');
  families = (): Promise<FamiliesResponse> => this.request('GET', '/api/ecu/families');

  discover = async (transport: TransportKind): Promise<DiscoveredDevice[]> =>
    (await this.request<{ devices: DiscoveredDevice[] }>('POST', '/api/ecu/discover', { transport })).devices;

  connect = (transport: TransportKind, deviceId?: string, family: ECUFamily = 'obd2'): Promise<ConnectResponse> =>
    this.request('POST', '/api/ecu/connect', { transport, deviceId, family });

  capabilities = (sessionId: string): Promise<ECUCapabilities> =>
    this.request('GET', `/api/ecu/${sessionId}/capabilities`);

  telemetry = (sessionId: string): Promise<TelemetrySample> => this.request('GET', `/api/ecu/${sessionId}/telemetry`);

  dtc = async (sessionId: string): Promise<DiagnosticTroubleCode[]> =>
    (await this.request<{ codes: DiagnosticTroubleCode[] }>('GET', `/api/ecu/${sessionId}/dtc`)).codes;

  disconnect = (sessionId: string): Promise<void> => this.request('DELETE', `/api/ecu/${sessionId}`);

  profiles = async (): Promise<EngineProfile[]> =>
    (await this.request<{ profiles: EngineProfile[] }>('GET', '/api/profiles')).profiles;

  matchVin = async (vin: string): Promise<EngineProfile[]> =>
    (await this.request<{ candidates: EngineProfile[] }>('GET', `/api/profiles/match/vin/${vin}`)).candidates;

  validateTune = (profileId: string, parameters: TuneParameters): Promise<ValidationResult> =>
    this.request('POST', '/api/tune/validate', { profileId, parameters });

  readTune = (sessionId: string): Promise<TuneData> => this.request('POST', `/api/tune/${sessionId}/read`);

  simulateTune = (sessionId: string, profileId: string, parameters: TuneParameters): Promise<TuneSimulationResult> =>
    this.request('POST', `/api/tune/${sessionId}/simulate`, { profileId, parameters });

  writeTune = (
    sessionId: string,
    profileId: string,
    parameters: TuneParameters,
    confirmed: boolean,
    reason?: string,
  ): Promise<{ snapshotId: string }> =>
    this.request('POST', `/api/tune/${sessionId}/write`, { profileId, parameters, confirmed, reason });

  // ----- diagnostics (scan / export / clear / relay / bridge) -----

  runScan = (sessionId: string, vehicle?: VehicleInfo, deep?: boolean): Promise<ScanReport> =>
    this.request('POST', `/api/diag/${sessionId}/scan`, { vehicle, deep });

  /** Fetching the scan also records it as exported on the server (this unlocks clearing). */
  exportScan = (sessionId: string, scanId: string): Promise<ScanReport> =>
    this.request('GET', `/api/diag/${sessionId}/scans/${scanId}`);

  /** The token is sent in the request body for this one call; the server never stores it. */
  relayScan = (
    sessionId: string,
    scanId: string,
    endpoint: string,
    token: string,
  ): Promise<{ ok: boolean; status: number; body: string }> =>
    this.request('POST', `/api/diag/${sessionId}/relay`, { scanId, endpoint, token });

  clearDtcs = (sessionId: string, scanId: string, confirmed: boolean): Promise<ClearDtcResult> =>
    this.request('POST', `/api/diag/${sessionId}/clear`, { scanId, confirmed });

  startBridge = (sessionId: string, port?: number): Promise<BridgeStatus> =>
    this.request('POST', `/api/diag/${sessionId}/bridge/start`, { port });

  stopBridge = (sessionId: string): Promise<BridgeStatus> => this.request('POST', `/api/diag/${sessionId}/bridge/stop`);

  bridgeStatus = (sessionId: string): Promise<BridgeStatus> => this.request('GET', `/api/diag/${sessionId}/bridge`);
}

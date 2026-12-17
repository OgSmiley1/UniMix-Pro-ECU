import {
  DiagnosticTroubleCode,
  ECUCapabilities,
  ECUFamily,
  ECUMetadata,
  ScanReport,
  VehicleInfo,
  TelemetrySample,
  TuneData,
  Transport,
} from '@unimix/shared-types';
import { UnsupportedOperationError } from '../../utils/errors';
import { sleep } from '../../utils/hex';

export interface ECUAdapter {
  readonly family: ECUFamily;
  /** Try to talk to the ECU. Resolves true when this adapter understands the connected ECU. */
  detect(): Promise<boolean>;
  getCapabilities(): ECUCapabilities;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  isConnected(): boolean;
  readMetadata(): Promise<ECUMetadata>;
  readTelemetry(): Promise<TelemetrySample>;
  readDtcs(): Promise<DiagnosticTroubleCode[]>;
  readTuneData(): Promise<TuneData>;
  /** Optional: only adapters that can really write maps implement this. */
  writeTuneData?(tune: TuneData): Promise<void>;
  /** Optional: full diagnostic scan (stored/pending codes, freeze frame, live snapshot). */
  runScan?(opts: {
    scanId: string;
    vehicle?: VehicleInfo;
    deep?: boolean;
    onProgress?: (message: string, fraction: number) => void;
  }): Promise<ScanReport>;
  /** Optional: Mode 04. The caller (session layer) enforces confirmation + export-first. */
  clearDtcs?(): Promise<{ response: string; remaining: Array<{ code: string; description: string }> }>;
  /** Start polling telemetry. Returns a function that stops the stream. */
  streamTelemetry(
    onSample: (sample: TelemetrySample) => void,
    onError: (error: Error) => void,
    intervalMs?: number,
  ): () => void;
}

export abstract class BaseECUAdapter implements ECUAdapter {
  abstract readonly family: ECUFamily;
  protected connected = false;

  constructor(protected readonly transport: Transport) {}

  abstract detect(): Promise<boolean>;
  abstract getCapabilities(): ECUCapabilities;
  abstract connect(): Promise<void>;
  abstract readMetadata(): Promise<ECUMetadata>;
  abstract readTelemetry(): Promise<TelemetrySample>;

  async disconnect(): Promise<void> {
    this.connected = false;
    await this.transport.disconnect();
  }

  isConnected(): boolean {
    return this.connected && this.transport.isConnected();
  }

  async readDtcs(): Promise<DiagnosticTroubleCode[]> {
    throw new UnsupportedOperationError(`${this.family}: reading trouble codes is not supported`);
  }

  async readTuneData(): Promise<TuneData> {
    throw new UnsupportedOperationError(`${this.family}: reading tune data is not supported`);
  }

  streamTelemetry(
    onSample: (sample: TelemetrySample) => void,
    onError: (error: Error) => void,
    intervalMs = 250,
  ): () => void {
    let stopped = false;
    const loop = async (): Promise<void> => {
      while (!stopped && this.isConnected()) {
        const started = Date.now();
        let failed = false;
        try {
          onSample(await this.readTelemetry());
        } catch (err) {
          failed = true;
          onError(err instanceof Error ? err : new Error(String(err)));
        }
        // Back off after an error (e.g. adapter busy with the bridge) instead of spinning.
        await sleep(failed ? 1000 : Math.max(10, intervalMs - (Date.now() - started)));
      }
    };
    void loop();
    return () => {
      stopped = true;
    };
  }
}

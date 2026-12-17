import { TelemetrySample } from './ecu.types';

export interface VehicleInfo {
  make?: string;
  model?: string;
  year?: number;
  notes?: string;
}

export interface DtcEntry {
  code: string;
  description: string;
}

export interface ReadinessMonitor {
  name: string;
  supported: boolean;
  /** true = the self-test has run since codes were last cleared. */
  complete: boolean;
}

export interface MilStatus {
  on: boolean;
  dtcCount: number;
  /** Emissions self-test ("readiness monitors") state, when the ECU reported it. */
  readiness?: ReadinessMonitor[];
}

export type FindingSeverity = 'urgent' | 'soon' | 'info' | 'ok';

/** One plain-language result of the analysis. */
export interface Finding {
  severity: FindingSeverity;
  title: string;
  /** What it means in plain words. */
  detail: string;
  /** The numbers or codes this conclusion is based on. */
  evidence?: string[];
  /** Likely causes, most likely first. */
  causes?: string[];
  /** What to do or check, in order. */
  actions: string[];
  codes?: string[];
}

export interface Diagnosis {
  status: 'ok' | 'attention' | 'urgent';
  headline: string;
  driveable: 'yes' | 'with-care' | 'no' | 'unknown';
  findings: Finding[];
  /** The short, ordered "do this next" list. */
  nextSteps: string[];
  /** Honest limits of what generic OBD-II can see. */
  caveats: string[];
}

/** One computer that answered on the standard diagnostic addresses (engine, gearbox...). */
export interface EcuScanResult {
  name: string;
  /** Request address, e.g. "7E0". */
  address: string;
  responded: boolean;
  storedDtcs: DtcEntry[];
  pendingDtcs: DtcEntry[];
  raw: Record<string, string[]>;
}

/** Result of probing one diagnostic address during a deep scan (read-only requests only). */
export interface ModuleProbe {
  address: string;
  responseAddress: string;
  /** Best guess of what it is (from the address pattern); "unknown" when unsure. */
  label: string;
  present: boolean;
  /** Protocol family the module answered in, when it could be told apart. */
  protocol?: 'uds' | 'kwp' | 'unknown';
  dtcs: Array<DtcEntry & { status?: string }>;
  /** Every request and its raw reply, so unknown modules can be studied later. */
  raw: Record<string, string[]>;
}

/** Result of a full diagnostic scan (codes, freeze frame, live snapshot). */
export interface ScanReport {
  app: 'unimix-pro-ecu';
  version: 3;
  scanId: string;
  timestamp: string;
  vehicle?: VehicleInfo;
  adapter: string;
  protocol?: string;
  vin?: string;
  batteryVoltage?: number;
  mil?: MilStatus;
  supportedPids: number[];
  storedDtcs: DtcEntry[];
  pendingDtcs: DtcEntry[];
  freezeFrameDtc?: DtcEntry;
  /** Sensor values recorded by the ECU at the moment the freeze-frame fault was set. */
  freezeFrameData?: TelemetrySample;
  live: TelemetrySample;
  /** Per-computer results on the standard OBD addresses (CAN only). */
  ecus?: EcuScanResult[];
  /** Deep scan only: every other module found on the bus. */
  modules?: ModuleProbe[];
  /** Plain-language analysis of everything above. */
  diagnosis?: Diagnosis;
  raw: {
    mode03: string[];
    mode07: string[];
    freezeFrame: string[];
  };
  /** Things that went wrong or were skipped during the scan (never silent). */
  notes: string[];
}

export interface ClearDtcRequest {
  confirmed: boolean;
  /** The scan that was exported first. Clearing erases evidence, so it is required. */
  scanId: string;
}

export interface ClearDtcResult {
  response: string;
  remainingStored: DtcEntry[];
}

export interface BridgeStatus {
  running: boolean;
  port?: number;
  clients: string[];
  bytesIn: number;
  bytesOut: number;
}

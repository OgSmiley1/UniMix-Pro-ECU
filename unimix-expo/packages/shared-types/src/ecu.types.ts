/** ECU families the platform knows about. OBD-II is the universal baseline. */
export type ECUFamily = 'obd2' | 'unichip' | 'haltech' | 'motec' | 'apexi' | 'unknown';

/** 'bt-classic' = classic Bluetooth SPP (most cheap ELM327 dongles); 'ble' = Bluetooth Low Energy. */
export type TransportKind = 'bt-classic' | 'wifi' | 'ble' | 'usb-serial' | 'can' | 'simulator';

export interface ECUIdentity {
  family: ECUFamily;
  /** Human readable name, e.g. "Generic OBD-II (ELM327)" */
  name: string;
  /** Vehicle identification number when the ECU exposes it (OBD-II Mode 09). */
  vin?: string;
  manufacturer?: string;
  firmwareVersion?: string;
  protocol?: string;
}

export interface ECUCapabilities {
  /** Live data (RPM, speed, MAP, ...). */
  canReadLiveData: boolean;
  canReadDtc: boolean;
  /** Mode 04 clear codes (always confirm-gated). */
  canClearDtc: boolean;
  /** Full scan: stored/pending codes, freeze frame, live snapshot, JSON export. */
  canScan: boolean;
  /** Reading the stored tune/maps. OBD-II cannot do this; aftermarket ECUs can. */
  canReadTune: boolean;
  /** Writing a tune. Always gated behind validation + confirmation by the backend. */
  canWriteTune: boolean;
  supportedTransports: TransportKind[];
  /** Free-text notes shown to the user (limits, requirements). */
  notes?: string[];
}

export interface ECUMetadata {
  identity: ECUIdentity;
  capabilities: ECUCapabilities;
  /** PIDs / parameters the ECU reported as supported. */
  supportedParameters: string[];
}

/** One telemetry reading. Missing values are simply omitted. */
export interface TelemetrySample {
  timestamp: number;
  rpm?: number;
  speedKph?: number;
  throttlePct?: number;
  coolantC?: number;
  intakeAirC?: number;
  mafGs?: number;
  mapKpa?: number;
  /** Boost in psi, derived from MAP minus barometric pressure. */
  boostPsi?: number;
  timingAdvanceDeg?: number;
  engineLoadPct?: number;
  shortFuelTrimPct?: number;
  longFuelTrimPct?: number;
  /** Bank 2 trims (V6/V8 engines). */
  shortFuelTrimB2Pct?: number;
  longFuelTrimB2Pct?: number;
  afr?: number;
  batteryV?: number;
  /** How long this live cycle took on the adapter, ms (for the update-rate display). */
  cycleMs?: number;
  /** Bank 2 wideband air/fuel ratio. */
  afrB2?: number;
  /** Downstream (after-catalyst) oxygen sensor voltages. */
  o2B1S2V?: number;
  o2B2S2V?: number;
  fuelLevelPct?: number;
  /** Catalyst temperatures (calculated by the ECU). */
  catTempB1C?: number;
  catTempB2C?: number;
  absLoadPct?: number;
  /** Air/fuel ratio the ECU is aiming for (commanded lambda x 14.7). */
  commandedAfr?: number;
  relThrottlePct?: number;
  ambientC?: number;
  pedalPct?: number;
  commandedThrottlePct?: number;
  oilTempC?: number;
  fuelRateLph?: number;
  /** Engine run time since start, seconds (Mode 01 PID 1F). */
  runTimeSec?: number;
  /** Distance driven with the check-engine light on, km (PID 21). */
  milDistanceKm?: number;
  /** Distance driven since codes were last cleared, km (PID 31). */
  distanceSinceClearKm?: number;
}

export type TelemetryParameter = keyof Omit<TelemetrySample, 'timestamp'>;

export interface DiagnosticTroubleCode {
  code: string;
  description?: string;
}

/**
 * Vendor-neutral summary of a tune. Adapters translate between this shape and the
 * ECU's native map format. Targets are expressed per load zone so the safety
 * validator can check them against an EngineProfile.
 */
export interface TuneParameters {
  afrTargets: {
    idle: number;
    cruise: number;
    wotNa?: number;
    wotBoost?: number;
  };
  boostTargetPsi?: number;
  timingDeg: {
    idle: number;
    cruise: number;
    wot: number;
  };
  /** Octane of the fuel the tune is written for (RON/AKI as per profile). */
  octane: number;
  /** True when the ECU/vehicle has a working knock sensor feeding back to the ECU. */
  knockFeedbackAvailable: boolean;
}

export interface TuneData {
  ecuFamily: string;
  readAt: number;
  parameters: TuneParameters;
  /** Opaque, adapter-specific raw payload (base64) kept for rollback. */
  raw?: string;
}

export type ValidationSeverity = 'error' | 'warning';

export interface ValidationIssue {
  severity: ValidationSeverity;
  rule: string;
  message: string;
}

export interface ValidationResult {
  ok: boolean;
  issues: ValidationIssue[];
}

export interface TuneWriteRequest {
  parameters: TuneParameters;
  /** Must be true; the backend refuses writes the user has not explicitly confirmed. */
  confirmed: boolean;
  /** Free-text reason stored in the audit log. */
  reason?: string;
}

export interface TuneSnapshot {
  id: string;
  sessionId: string;
  takenAt: number;
  tune: TuneData;
}

export interface TuneSimulationResult {
  validation: ValidationResult;
  /** Human readable diff against the current tune. */
  changes: string[];
}

// ----- Tune switches -----

export type SwitchGroup = 'Fuel' | 'Air & throttle' | 'Ignition' | 'Limits' | 'Sound' | 'Launch' | 'Cooling & idle';

/** Which kind of tuning hardware can actually apply a switch. */
export type TuneHardware = 'standalone' | 'piggyback' | 'reflash';

export interface TuneSwitchDef {
  id: string;
  label: string;
  group: SwitchGroup;
  kind: 'toggle' | 'number';
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  /** Stock / off value. */
  defaultValue: boolean | number;
  /** What it does, in plain words. */
  description: string;
  risks: string[];
  appliesWith: TuneHardware[];
  /** User must tick "I understand" before it can be enabled. */
  needsAcknowledge?: boolean;
  /** Only meaningful on boosted engines. */
  boostedOnly?: boolean;
}

export interface TuneVehicleSetup {
  /** Catalytic converters fitted (the default on any road car). */
  catalyticConverters: boolean;
  /** The car is used on a closed track only. */
  trackOnly: boolean;
  fuelOctane: number;
  /** What tuning hardware is fitted, if any. */
  hardware: TuneHardware | 'none';
}

export interface TunePlan {
  profileId?: string;
  setup: TuneVehicleSetup;
  values: Record<string, boolean | number>;
  acknowledged: string[];
}

export type SwitchApplyStatus = 'stock' | 'plan-ready' | 'needs-hardware' | 'blocked';

export interface SwitchEvaluation {
  id: string;
  value: boolean | number;
  status: SwitchApplyStatus;
  /** Why it is in that status, in plain words. */
  reason: string;
  warnings: string[];
}

export interface TunePlanResult {
  ok: boolean;
  evaluations: SwitchEvaluation[];
  /** Overall honest summary of what can happen with the hardware on this car. */
  summary: string;
}

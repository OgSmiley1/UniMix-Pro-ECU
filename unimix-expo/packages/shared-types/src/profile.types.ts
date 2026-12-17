export type AspirationType = 'na' | 'turbo' | 'twin-turbo' | 'supercharged' | 'diesel-turbo';

export interface Range {
  min: number;
  max: number;
}

export interface EngineProfile {
  id: string;
  make: string;
  model: string;
  engine: string;
  displacementL: number;
  cylinders: number;
  aspiration: AspirationType;
  compressionRatio: number;
  redlineRpm: number;
  stockPowerHp?: number;
  /** Chassis/vehicle codes this profile commonly applies to (informational). */
  vehicles?: string[];
  /** Case-insensitive WMI prefixes (first 3 VIN chars) used for coarse matching. */
  vinWmiPrefixes?: string[];

  afr: {
    idle: Range;
    cruise: Range;
    wotNa?: Range;
    wotBoost?: Range;
  };
  /** Boost limits in psi. Absent for naturally aspirated engines. */
  boostPsi?: {
    stockSafe: Range;
    aftermarket: Range;
    absoluteMax: number;
  };
  timingDeg: {
    idle: number;
    cruise: number;
    wot: number;
    /** Degrees of timing to pull per psi of boost on pump fuel. */
    retardPerPsi?: number;
    maxTotal: number;
  };
  fuel: {
    minOctane: number;
    recommendedOctane: number;
  };
  safetyRules: string[];
  notes?: string[];
}

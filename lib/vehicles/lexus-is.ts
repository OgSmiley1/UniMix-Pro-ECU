/**
 * Lexus IS variant catalogue (XE10 1999–2005 and XE20 2005–2013), covering
 * North America, GCC/Middle East and Japanese import markets. VIN prefix
 * matching is a hint; the app always asks the user to confirm before
 * marking a vehicle as identified. Many GCC cars do not answer the Mode 09
 * VIN request at all, so manual selection is the normal path.
 */

export type LexusIsGeneration = 'XE10' | 'XE20';
export type LexusIsMarket = 'US' | 'EU' | 'GCC' | 'JDM' | 'Other';

export interface LexusIsVariant {
  id: string;
  generation: LexusIsGeneration;
  years: [number, number];
  market: LexusIsMarket[];
  engine: string;
  engineCode: string;
  displacementL: number;
  transmission: string;
  ecu: string;
  /** Known VIN WMI / VDS fragments. These are hints, not identification. */
  vinHints: string[];
  caliperInfo?: string;
  notes?: string;
  /** Tachometer redline used for gauges and warnings. */
  redlineRpm: number;
  /** True when redlineRpm is confirmed from a factory source. */
  redlineVerified?: boolean;
  powerHp?: number;
  torqueNm?: number;
  /** Normal-range limits used to flag readings on this engine. */
  thresholds?: VariantThresholds;
}

export interface VariantThresholds {
  /** Fully warm coolant temperature band, °C. */
  coolantNormalC: [number, number];
  /** Coolant above this is overheating, °C. */
  coolantHotC: number;
  /** Charging voltage band with the engine running, V. */
  chargingV: [number, number];
  /** Rested battery voltage below this is low, V. */
  batteryLowV: number;
  /** |short + long| fuel trim above this deserves attention, %. */
  fuelTrimWarnPct: number;
  /** |short + long| fuel trim at which ECUs typically set a lean/rich code, %. */
  fuelTrimFaultPct: number;
  /** Warm idle speed band, rpm. */
  idleRpm: [number, number];
}

/** Generic thresholds for a healthy, warm, port-injected petrol engine. */
export const DEFAULT_THRESHOLDS: VariantThresholds = {
  coolantNormalC: [80, 100],
  coolantHotC: 108,
  chargingV: [13.2, 14.8],
  batteryLowV: 12.2,
  fuelTrimWarnPct: 10,
  fuelTrimFaultPct: 25,
  idleRpm: [600, 850],
};

export function thresholdsFor(v: LexusIsVariant | null): VariantThresholds {
  return v?.thresholds ?? DEFAULT_THRESHOLDS;
}

export const LEXUS_IS_VARIANTS: LexusIsVariant[] = [
  {
    id: 'is300-xe10-2jz-ge',
    redlineRpm: 6800,
    generation: 'XE10',
    years: [2001, 2005],
    market: ['US', 'EU', 'GCC', 'JDM', 'Other'],
    engine: '3.0L I6 2JZ-GE (Altezza RS200/IS 300)',
    engineCode: '2JZ-GE',
    displacementL: 3.0,
    transmission: '5-speed auto / 5-speed manual (US ’02–’05 SportCross)',
    ecu: 'Denso 89661-53xxx (CAN not standard pre-’04 in some markets)',
    vinHints: ['JTHBD1', 'JTHBD182', 'JT1'],
    notes:
      'Early XE10s in some markets used ISO 9141-2 K-line; 2004+ US cars use CAN. Auto-protocol handles both.',
  },
  {
    id: 'is200-xe10-1g-fe',
    redlineRpm: 6600,
    generation: 'XE10',
    years: [1999, 2005],
    market: ['EU', 'GCC', 'JDM', 'Other'],
    engine: '2.0L I6 1G-FE (IS 200 / Altezza AS200)',
    engineCode: '1G-FE',
    displacementL: 2.0,
    transmission: '5-speed manual or 4-speed auto',
    ecu: 'Denso 89661-53xxx (K-line)',
    vinHints: ['JTHBE1', 'SXE10', 'GXE10'],
    notes:
      'GCC and EU IS 200 is mechanically similar to the JDM Altezza AS200; uses ISO 9141-2 in most markets.',
  },
  {
    id: 'altezza-rs200-sxe10-3sge',
    redlineRpm: 7700,
    generation: 'XE10',
    years: [1998, 2005],
    market: ['JDM', 'Other'],
    engine: '2.0L I4 3S-GE BEAMS (Altezza RS200)',
    engineCode: '3S-GE',
    displacementL: 2.0,
    transmission: '6-speed manual or 5-speed auto',
    ecu: 'Denso 89661-53xxx (K-line)',
    vinHints: ['SXE10'],
    notes:
      'JDM-only RS200 with the 210 PS BEAMS; often imported to GCC as grey-market cars.',
  },
  {
    id: 'is250-gse20-4gr-fse',
    redlineRpm: 6400,
    generation: 'XE20',
    years: [2005, 2013],
    market: ['US', 'EU', 'GCC', 'JDM', 'Other'],
    engine: '2.5L V6 4GR-FSE',
    engineCode: '4GR-FSE',
    displacementL: 2.5,
    transmission: '6-speed auto or 6-speed manual (RWD / AWD)',
    ecu: 'Denso 89661-53xxx (ISO 15765-4 CAN 11/500)',
    vinHints: ['JTHBK262', 'JTHBK26', 'GSE20'],
    notes: 'IS 250 XE20 is the common GCC spec; direct-injection D-4.',
  },
  {
    id: 'is300-gse22-3gr-fe',
    redlineRpm: 6500,
    redlineVerified: false,
    powerHp: 228,
    torqueNm: 300,
    generation: 'XE20',
    years: [2006, 2013],
    market: ['GCC', 'Other'],
    engine: '3.0L V6 3GR-FE (IS 300, GSE22)',
    engineCode: '3GR-FE',
    displacementL: 3.0,
    transmission: '6-speed automatic, rear-wheel drive',
    ecu: 'Denso (ISO 15765-4 CAN 11/500)',
    // No reliable VIN fragment known: many GCC IS 300s do not answer Mode 09
    // VIN at all, so this variant is chosen manually.
    vinHints: [],
    thresholds: {
      ...DEFAULT_THRESHOLDS,
      idleRpm: [600, 800],
    },
    notes:
      'Middle East / China market IS 300: 2,995 cc port-injected V6 (no direct injection), Dual VVT-i, timing chain, 228 hp @ 6,200 rpm and 300 Nm @ 4,400 rpm. Two banks: compare bank 1 and bank 2 fuel trims. Redline 6,500 rpm is not confirmed from a Lexus document; check the red zone on your tachometer.',
  },
  {
    id: 'is350-gse21-2gr-fse',
    redlineRpm: 6700,
    generation: 'XE20',
    years: [2005, 2013],
    market: ['US', 'GCC', 'JDM', 'Other'],
    engine: '3.5L V6 2GR-FSE',
    engineCode: '2GR-FSE',
    displacementL: 3.5,
    transmission: '6-speed auto (US) / 6-speed auto (GCC)',
    ecu: 'Denso 89661-53xxx (ISO 15765-4 CAN 11/500)',
    vinHints: ['JTHBE262', 'JTHBE26', 'GSE21'],
    notes: 'GCC IS 350 is a common target for aftermarket diagnostics.',
  },
  {
    id: 'isf-use20-2ur-gse',
    redlineRpm: 6800,
    generation: 'XE20',
    years: [2008, 2014],
    market: ['US', 'GCC', 'JDM', 'Other'],
    engine: '5.0L V8 2UR-GSE',
    engineCode: '2UR-GSE',
    displacementL: 5.0,
    transmission: '8-speed Sport Direct Shift',
    ecu: 'Denso 89661-53xxx (ISO 15765-4 CAN 11/500)',
    vinHints: ['JTHBP262', 'USE20'],
    notes: 'IS F; standard J1979 live data works, enhanced coding needs Techstream.',
  },
];

/** Score each variant by how well its VIN hints match. Highest wins; ties
 * remain ambiguous and the UI asks the user to confirm. */
export function matchVariants(vin: string | null): {
  variant: LexusIsVariant;
  score: number;
}[] {
  const v = (vin || '').toUpperCase();
  return LEXUS_IS_VARIANTS.map((variant) => {
    let score = 0;
    for (const hint of variant.vinHints) {
      if (v.includes(hint)) score = Math.max(score, hint.length);
    }
    return { variant, score };
  }).sort((a, b) => b.score - a.score);
}

export function bestLexusIsGuess(vin: string | null): LexusIsVariant | null {
  const ranked = matchVariants(vin).filter((r) => r.score > 0);
  if (ranked.length === 0) return null;
  // Only commit to a guess when the top score dominates.
  if (ranked.length === 1 || ranked[0].score > ranked[1].score) {
    return ranked[0].variant;
  }
  return null;
}

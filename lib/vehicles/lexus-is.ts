/**
 * Lexus IS 300 (2002–2010) variant catalogue, covering North America,
 * GCC/Middle East and Japanese import markets. VIN prefix matching is a
 * hint; the app always asks the user to confirm before marking a vehicle
 * as identified.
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
}

export const LEXUS_IS_VARIANTS: LexusIsVariant[] = [
  {
    id: 'is300-xe10-2jz-ge',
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
    id: 'is350-gse21-2gr-fse',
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

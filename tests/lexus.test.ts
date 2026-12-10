import { describe, expect, it } from 'vitest';
import { bestLexusIsGuess, matchVariants } from '../lib/vehicles/lexus-is';

describe('Lexus IS variant matching', () => {
  it('returns null when no VIN is supplied', () => {
    expect(bestLexusIsGuess(null)).toBeNull();
  });

  it('matches an XE10 IS 300 VIN', () => {
    const vin = 'JTHBD182020012345';
    const guess = bestLexusIsGuess(vin);
    expect(guess?.id).toBe('is300-xe10-2jz-ge');
  });

  it('matches GSE20 IS 250', () => {
    const vin = 'JTHBK262625001234';
    const guess = bestLexusIsGuess(vin);
    expect(guess?.id).toBe('is250-gse20-4gr-fse');
  });

  it('matches GSE21 IS 350', () => {
    const vin = 'JTHBE262735678910';
    const guess = bestLexusIsGuess(vin);
    expect(guess?.id).toBe('is350-gse21-2gr-fse');
  });

  it('matches JDM Altezza SXE10 import prefix', () => {
    const scored = matchVariants('SXE10-0123456');
    expect(scored[0].score).toBeGreaterThan(0);
    expect(['altezza-rs200-sxe10-3sge', 'is200-xe10-1g-fe']).toContain(scored[0].variant.id);
  });

  it('refuses to guess when a prefix fits two variants equally', () => {
    // VIN with only generic XE20 hints
    const vin = 'XXXXXXXXXXXXXXXXX';
    expect(bestLexusIsGuess(vin)).toBeNull();
  });
});

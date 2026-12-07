import { describe, expect, it } from 'vitest';
import {
  buildInternalEan13,
  gtinCheckDigit,
  isValidGtin,
  validateBarcode,
} from '../../src/utils/barcode.js';

describe('barcode utils', () => {
  it('computes GS1 check digits', () => {
    expect(gtinCheckDigit('400638133393')).toBe(1); // EAN-13 4006381333931
    expect(gtinCheckDigit('03600029145')).toBe(2); // UPC-A 036000291452
    expect(gtinCheckDigit('9638507')).toBe(4); // EAN-8 96385074
  });

  it('validates real-world GTINs', () => {
    expect(isValidGtin('4006381333931')).toBe(true);
    expect(isValidGtin('036000291452')).toBe(true);
    expect(isValidGtin('96385074')).toBe(true);
    expect(isValidGtin('4006381333932')).toBe(false);
  });

  it('builds internal EAN-13 codes in the restricted-circulation range', () => {
    const code = buildInternalEan13(1);
    expect(code).toBe('2000000000015');
    expect(code).toHaveLength(13);
    expect(isValidGtin(code)).toBe(true);
    expect(isValidGtin(buildInternalEan13(987_654_321))).toBe(true);
    expect(() => buildInternalEan13(0)).toThrow(RangeError);
    expect(() => buildInternalEan13(1_000_000_000)).toThrow(RangeError);
  });

  it('accepts alphanumeric codes but checks numeric GTIN lengths', () => {
    expect(validateBarcode('ABC-12345')).toEqual({ valid: true });
    expect(validateBarcode('4006381333931')).toEqual({ valid: true });
    expect(validateBarcode('4006381333932')).toMatchObject({
      valid: false,
      reason: 'Invalid barcode check digit',
    });
    expect(validateBarcode('12')).toMatchObject({ valid: false });
    expect(validateBarcode('bad code!')).toMatchObject({ valid: false });
  });
});

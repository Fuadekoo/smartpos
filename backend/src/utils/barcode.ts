/**
 * GTIN / EAN / UPC barcode helpers.
 *
 * Generated barcodes use the EAN-13 "restricted circulation" range (prefix 2),
 * which GS1 reserves for in-store use: they will never clash with a
 * manufacturer's barcode. We use prefix "200" + a 9-digit sequence + check digit.
 */

export const INTERNAL_BARCODE_PREFIX = '200';
const GTIN_LENGTHS = new Set([8, 12, 13, 14]);

/** GS1 mod-10 check digit for the digits *without* the check digit. */
export function gtinCheckDigit(body: string): number {
  if (!/^\d+$/.test(body)) throw new Error('GTIN body must be numeric');
  let sum = 0;
  // Weights alternate 3,1,3,1... starting from the rightmost body digit.
  for (let i = 0; i < body.length; i += 1) {
    const digit = Number(body[body.length - 1 - i]);
    sum += digit * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

export function isNumericGtinLength(code: string): boolean {
  return /^\d+$/.test(code) && GTIN_LENGTHS.has(code.length);
}

/** True when `code` is a numeric GTIN-8/12/13/14 with a correct check digit. */
export function isValidGtin(code: string): boolean {
  if (!isNumericGtinLength(code)) return false;
  return gtinCheckDigit(code.slice(0, -1)) === Number(code.at(-1));
}

/** Builds an internal EAN-13 from a sequence number (1 .. 999,999,999). */
export function buildInternalEan13(sequence: number): string {
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > 999_999_999) {
    throw new RangeError('Barcode sequence out of range');
  }
  const body = `${INTERNAL_BARCODE_PREFIX}${String(sequence).padStart(9, '0')}`;
  return `${body}${gtinCheckDigit(body)}`;
}

/**
 * Validates a user-supplied barcode. Numeric codes of a standard GTIN length
 * must have a valid check digit (this catches scanner/typing errors); other
 * formats (e.g. Code 128 alphanumerics used by some suppliers) are accepted.
 */
export function validateBarcode(code: string): { valid: true } | { valid: false; reason: string } {
  if (!/^[A-Za-z0-9-]{4,64}$/.test(code)) {
    return { valid: false, reason: 'Barcode must be 4-64 letters, digits or dashes' };
  }
  if (isNumericGtinLength(code) && !isValidGtin(code)) {
    return { valid: false, reason: 'Invalid barcode check digit' };
  }
  return { valid: true };
}

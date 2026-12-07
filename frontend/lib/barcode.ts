/** Barcode checks, identical to the API's (backend/src/utils/barcode.ts). */
const GTIN_LENGTHS = new Set([8, 12, 13, 14]);

/** GS1 mod-10 check digit for the digits without the check digit. */
export function gtinCheckDigit(body: string): number {
  let sum = 0;
  for (let i = 0; i < body.length; i += 1) {
    sum += Number(body[body.length - 1 - i]) * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

/**
 * Numeric EAN/UPC lengths must have a correct check digit (catches typing
 * errors); other codes (supplier Code 128 labels) need 4-64 letters, digits or dashes.
 */
export function barcodeProblem(code: string): string | null {
  if (!/^[A-Za-z0-9-]{4,64}$/.test(code)) return "Use 4–64 letters, digits or dashes";
  if (/^\d+$/.test(code) && GTIN_LENGTHS.has(code.length)) {
    if (gtinCheckDigit(code.slice(0, -1)) !== Number(code.at(-1))) {
      return "The check digit is wrong. Re-scan or re-type the barcode";
    }
  }
  return null;
}

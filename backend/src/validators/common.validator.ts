import { z } from 'zod';
import '../docs/registry.js';

export const uuidSchema = z.uuid('Must be a valid UUID');

export const idParamSchema = z.object({ id: uuidSchema });

/** Accepts "true"/"false" in query strings. */
export const booleanQuery = z.enum(['true', 'false']).transform((value) => value === 'true');

export const trimmedString = (max: number) => z.string().trim().min(1).max(max);

export const optionalNullableString = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .optional();

export const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9 ()-]{7,20}$/, 'Invalid phone number');

/**
 * Decimal inputs arrive as strings ("45.50") or JSON numbers (45.5) and are
 * normalised to strings for exact Decimal handling. Floats never reach the
 * database or calculations.
 */
function decimalString(maxIntegerDigits: number, maxScale: number, label: string) {
  const digit = String.raw`\d`;
  const pattern = new RegExp(
    `^${digit}{1,${maxIntegerDigits}}(${String.raw`\.`}${digit}{1,${maxScale}})?$`,
  );
  return z
    .union([z.string().trim(), z.number().finite().nonnegative()])
    .transform((value) => (typeof value === 'number' ? String(value) : value))
    .refine((value) => pattern.test(value), {
      message: `${label} must be a non-negative number with at most ${maxScale} decimal places`,
    });
}

/** Money: up to 12 integer digits, 2 decimals. */
export const moneySchema = decimalString(12, 2, 'Amount').openapi({
  type: 'string',
  example: '45.50',
});
/** Unit cost: 4 decimals (weighted-average costing). */
export const costSchema = decimalString(10, 4, 'Cost').openapi({
  type: 'string',
  example: '38.2500',
});
/** Quantity: 3 decimals (weighed goods). */
export const quantitySchema = decimalString(11, 3, 'Quantity').openapi({
  type: 'string',
  example: '2.5',
});
/** Percentage rate 0-100 with 4 decimals. */
export const rateSchema = decimalString(3, 4, 'Rate')
  .refine((value) => Number(value) <= 100, 'Rate cannot exceed 100')
  .openapi({ type: 'string', example: '15' });

/** Accepts ISO dates or datetimes and returns a Date. */
export const dateInput = z.coerce.date();

export const codeSchema = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .transform((value) => value.toUpperCase())
    .pipe(z.string().regex(/^[A-Z0-9_-]+$/, 'Use letters, numbers, dashes or underscores'));

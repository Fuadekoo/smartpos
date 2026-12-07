import { Prisma } from '../generated/prisma/client.js';

/**
 * Exact decimal arithmetic for money and quantities (decimal.js via Prisma).
 * Never use JavaScript numbers for financial calculations.
 */
export const Decimal = Prisma.Decimal;
export type Decimal = Prisma.Decimal;
export type DecimalInput = Prisma.Decimal | string | number;

const ROUND_HALF_UP = Prisma.Decimal.ROUND_HALF_UP;

export const ZERO = new Decimal(0);
export const ONE_HUNDRED = new Decimal(100);

export function toDecimal(value: DecimalInput | null | undefined): Decimal {
  if (value === null || value === undefined) return ZERO;
  if (value instanceof Decimal) return value;
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new TypeError(`Cannot convert non-finite number ${value} to Decimal`);
  }
  return new Decimal(value);
}

/** Round to currency precision (2 dp, half-up — standard commercial rounding). */
export function roundMoney(value: DecimalInput): Decimal {
  return toDecimal(value).toDecimalPlaces(2, ROUND_HALF_UP);
}

/** Round unit costs to 4 dp (matches Decimal(14,4) columns). */
export function roundCost(value: DecimalInput): Decimal {
  return toDecimal(value).toDecimalPlaces(4, ROUND_HALF_UP);
}

/** Round quantities to 3 dp (matches Decimal(14,3) columns). */
export function roundQuantity(value: DecimalInput): Decimal {
  return toDecimal(value).toDecimalPlaces(3, ROUND_HALF_UP);
}

export function sum(values: Iterable<DecimalInput>): Decimal {
  let total = ZERO;
  for (const value of values) total = total.plus(toDecimal(value));
  return total;
}

/** `rate` percent of `amount`, e.g. percentOf(200, 15) = 30. Not rounded. */
export function percentOf(amount: DecimalInput, rate: DecimalInput): Decimal {
  return toDecimal(amount).times(toDecimal(rate)).dividedBy(ONE_HUNDRED);
}

export function maxDecimal(a: DecimalInput, b: DecimalInput): Decimal {
  return Decimal.max(toDecimal(a), toDecimal(b));
}

export function minDecimal(a: DecimalInput, b: DecimalInput): Decimal {
  return Decimal.min(toDecimal(a), toDecimal(b));
}

/**
 * Splits `total` across `weights` proportionally so the parts sum exactly to
 * `total` (largest-remainder method). Used to allocate order-level discounts
 * across line items without losing or inventing a cent.
 */
export function allocateProportionally(total: DecimalInput, weights: DecimalInput[]): Decimal[] {
  const amount = roundMoney(total);
  const ws = weights.map(toDecimal);
  const weightSum = sum(ws);
  if (ws.length === 0) return [];
  if (weightSum.isZero()) {
    return ws.map((_, index) => (index === 0 ? amount : ZERO));
  }

  const raw = ws.map((w) => amount.times(w).dividedBy(weightSum));
  const floored = raw.map((r) => r.toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN));
  let remainderCents = amount.minus(sum(floored)).times(100).round().toNumber();

  const order = raw
    .map((r, index) => ({ index, fraction: r.minus(floored[index] ?? ZERO) }))
    .sort((a, b) => b.fraction.comparedTo(a.fraction));

  const result = [...floored];
  for (const { index } of order) {
    if (remainderCents <= 0) break;
    result[index] = (result[index] ?? ZERO).plus('0.01');
    remainderCents -= 1;
  }
  return result;
}

/** Serialise for API responses: money always as a fixed 2-dp string. */
export function formatMoney(value: DecimalInput): string {
  return roundMoney(value).toFixed(2);
}

/** Unit costs as fixed 4-dp strings. */
export function formatCost(value: DecimalInput): string {
  return roundCost(value).toFixed(4);
}

/** Quantities/rates as normalised strings without trailing zeros ("2.5", "10"). */
export function formatQuantity(value: DecimalInput): string {
  return toDecimal(value).toString();
}

export function formatNullableMoney(value: DecimalInput | null | undefined): string | null {
  return value === null || value === undefined ? null : formatMoney(value);
}

export function formatNullableQuantity(value: DecimalInput | null | undefined): string | null {
  return value === null || value === undefined ? null : formatQuantity(value);
}

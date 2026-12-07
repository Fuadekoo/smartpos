/**
 * Exact decimal arithmetic for offline pricing, as fractions of BigInts, so
 * the till's offline totals match the server's (decimal.js, half-up rounding)
 * to the cent. Only used while the server is unreachable.
 */
export interface Exact {
  n: bigint;
  d: bigint;
}

const TEN = BigInt(10);
const ZERO_N = BigInt(0);
const ONE_N = BigInt(1);

function gcd(a: bigint, b: bigint): bigint {
  let x = a < ZERO_N ? -a : a;
  let y = b < ZERO_N ? -b : b;
  while (y !== ZERO_N) [x, y] = [y, x % y];
  return x === ZERO_N ? ONE_N : x;
}

function norm(n: bigint, d: bigint): Exact {
  if (d < ZERO_N) [n, d] = [-n, -d];
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
}

/** Parses "12.5", "-3", "0.125" (also numbers, null → 0). */
export function ex(value: string | number | Exact | null | undefined): Exact {
  if (value === null || value === undefined || value === "") return { n: ZERO_N, d: ONE_N };
  if (typeof value === "object") return value;
  const text = typeof value === "number" ? String(value) : value.trim();
  const match = /^(-?)(\d*)(?:\.(\d*))?$/.exec(text);
  if (!match) throw new Error(`Not a number: ${text}`);
  const [, sign, whole = "", fraction = ""] = match;
  const digits = BigInt(`${whole || "0"}${fraction}` || "0");
  return norm(sign ? -digits : digits, TEN ** BigInt(fraction.length));
}

export const ZERO: Exact = { n: ZERO_N, d: ONE_N };
export const ONE: Exact = { n: ONE_N, d: ONE_N };
export const HUNDRED: Exact = { n: BigInt(100), d: ONE_N };

export const add = (a: Exact, b: Exact) => norm(a.n * b.d + b.n * a.d, a.d * b.d);
export const sub = (a: Exact, b: Exact) => norm(a.n * b.d - b.n * a.d, a.d * b.d);
export const mul = (a: Exact, b: Exact) => norm(a.n * b.n, a.d * b.d);
export function div(a: Exact, b: Exact): Exact {
  if (b.n === ZERO_N) throw new Error("Division by zero");
  return norm(a.n * b.d, a.d * b.n);
}
export function cmp(a: Exact, b: Exact): number {
  const diff = a.n * b.d - b.n * a.d;
  return diff === ZERO_N ? 0 : diff > ZERO_N ? 1 : -1;
}
export const isZero = (a: Exact) => a.n === ZERO_N;
export const isInteger = (a: Exact) => a.d === ONE_N;
export const min = (a: Exact, b: Exact) => (cmp(a, b) <= 0 ? a : b);
export const sum = (values: Exact[]) => values.reduce(add, ZERO);
/** `rate` percent of `amount` (not rounded). */
export const percentOf = (amount: Exact, rate: Exact) => div(mul(amount, rate), HUNDRED);

/** Rounds half away from zero (decimal.js ROUND_HALF_UP) to `dp` places. */
export function round(a: Exact, dp = 2): Exact {
  const scale = TEN ** BigInt(dp);
  const scaled = a.n * scale;
  const negative = scaled < ZERO_N;
  const abs = negative ? -scaled : scaled;
  let q = abs / a.d;
  if ((abs % a.d) * BigInt(2) >= a.d) q += ONE_N;
  return norm(negative ? -q : q, scale);
}

/** Truncates toward zero (decimal.js ROUND_DOWN) to `dp` places. */
export function truncate(a: Exact, dp = 2): Exact {
  const scale = TEN ** BigInt(dp);
  return norm((a.n * scale) / a.d, scale);
}

/** Fixed decimal places, e.g. money "12.50". */
export function toFixed(a: Exact, dp = 2): string {
  const r = round(a, dp);
  const scale = TEN ** BigInt(dp);
  const scaled = (r.n * scale) / r.d;
  const negative = scaled < ZERO_N;
  const digits = (negative ? -scaled : scaled).toString().padStart(dp + 1, "0");
  const text = dp ? `${digits.slice(0, -dp)}.${digits.slice(-dp)}` : digits;
  return negative ? `-${text}` : text;
}

/** Normalised without trailing zeros ("2.5", "10"), like the server's quantities. */
export function toPlain(a: Exact, maxDp = 6): string {
  const text = toFixed(a, maxDp);
  return text.includes(".") ? text.replace(/\.?0+$/, "") : text;
}

/**
 * Exact money arithmetic for the few calculations the UI does itself (tendered
 * amounts, change, remaining balance). Works in whole cents; prices and totals
 * always come from the server.
 */
export function toCents(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === "") return 0;
  const text = typeof value === "number" ? value.toFixed(2) : value.trim();
  if (!/^-?\d+(\.\d+)?$/.test(text)) return 0;
  const negative = text.startsWith("-");
  const [whole, fraction = ""] = text.replace("-", "").split(".");
  const cents = Number(whole) * 100 + Number((fraction + "00").slice(0, 2));
  // Round half up on a third decimal digit, if any.
  const rounded = fraction.length > 2 && Number(fraction[2]) >= 5 ? cents + 1 : cents;
  return negative ? -rounded : rounded;
}

export function fromCents(cents: number): string {
  const negative = cents < 0;
  const abs = Math.abs(cents);
  const text = `${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
  return negative ? `-${text}` : text;
}

export function sumCents(values: Array<string | number>): number {
  return values.reduce<number>((total, v) => total + toCents(v), 0);
}

/**
 * Suggested cash amounts a customer is likely to hand over for `totalCents`:
 * the exact amount, then the next round amounts using common banknotes.
 */
export function quickCashAmounts(totalCents: number, notes = [10, 50, 100, 200]): number[] {
  if (totalCents <= 0) return [];
  const options = new Set<number>([totalCents]);
  for (const note of notes) {
    const step = note * 100;
    const next = Math.ceil(totalCents / step) * step;
    if (next > totalCents) options.add(next);
  }
  return [...options].sort((a, b) => a - b).slice(0, 5);
}

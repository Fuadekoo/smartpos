import { COST_PATTERN, QUANTITY_PATTERN } from "@/lib/api/inventory";
import type { MessageKey } from "@/lib/i18n";

/** Allows typing partial decimals ("12.", "0.25") but nothing else. */
export const QUANTITY_TYPING = /^\d*(\.\d{0,3})?$/;
export const COST_TYPING = /^\d*(\.\d{0,4})?$/;

/** Validation message key for a quantity field, or null when it's fine. */
export function quantityProblem(
  value: string,
  { allowDecimal = true, allowZero = false }: { allowDecimal?: boolean; allowZero?: boolean } = {},
): MessageKey | null {
  const text = value.trim();
  if (!text) return "inventory.err.enterQuantity";
  if (!QUANTITY_PATTERN.test(text)) return "inventory.err.maxDecimals3";
  const n = Number(text);
  if (!allowZero && n <= 0) return "inventory.err.greaterThanZero";
  if (!allowDecimal && !Number.isInteger(n)) return "inventory.err.wholeUnits";
  return null;
}

/** Validation message key for a unit cost field, or null when it's fine. */
export function costProblem(value: string): MessageKey | null {
  const text = value.trim();
  if (!text) return "inventory.err.enterUnitCost";
  if (!COST_PATTERN.test(text)) return "inventory.err.maxDecimals4";
  return null;
}

/** Signed quantity with a leading "+" for increases. */
export function signed(value: string | number, format: (v: number) => string): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  if (n > 0) return `+${format(n)}`;
  if (n < 0) return `-${format(Math.abs(n))}`;
  return format(0);
}

/** Tailwind text colour for a signed change. */
export function changeTone(value: string | number): string {
  const n = Number(value);
  if (n > 0) return "text-emerald-700 dark:text-emerald-400";
  if (n < 0) return "text-destructive";
  return "text-muted-foreground";
}

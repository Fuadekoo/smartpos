/**
 * Display formatting. The API sends money and quantities as decimal strings
 * ("1250.50"); they are only formatted here, never used for arithmetic.
 */

/** Business currency and time zone (match the backend's `currency` setting and BUSINESS_TIMEZONE). */
export const CURRENCY = {
  code: process.env.NEXT_PUBLIC_CURRENCY_CODE || "ETB",
  symbol: process.env.NEXT_PUBLIC_CURRENCY_SYMBOL || "Br",
};
export const BUSINESS_TIMEZONE = process.env.NEXT_PUBLIC_BUSINESS_TIMEZONE || "Africa/Addis_Ababa";
const LOCALE = "en-US";

type Numeric = string | number | null | undefined;

function toNumber(value: Numeric): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

const moneyFormat = new Intl.NumberFormat(LOCALE, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const compactFormat = new Intl.NumberFormat(LOCALE, {
  notation: "compact",
  maximumFractionDigits: 1,
});
const integerFormat = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 });
const quantityFormat = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 3 });

/** "Br 1,250.50"; "—" when the value is missing (for example hidden financial figures). */
export function formatMoney(value: Numeric, { symbol = true } = {}): string {
  const n = toNumber(value);
  if (n === null) return "—";
  const text = moneyFormat.format(Math.abs(n));
  const signed = n < 0 ? `-${text}` : text;
  return symbol ? `${CURRENCY.symbol} ${signed}` : signed;
}

/** "Br 12.5K" for axis ticks and tight spaces. */
export function formatMoneyCompact(value: Numeric): string {
  const n = toNumber(value);
  return n === null ? "—" : `${CURRENCY.symbol} ${compactFormat.format(n)}`;
}

export function formatNumber(value: Numeric): string {
  const n = toNumber(value);
  return n === null ? "—" : integerFormat.format(n);
}

/** Quantities keep up to 3 decimals (weighed goods). */
export function formatQuantity(value: Numeric): string {
  const n = toNumber(value);
  return n === null ? "—" : quantityFormat.format(n);
}

/** "12.5%" from "12.50" (the API sends percentages as numbers of percent). */
export function formatPercent(value: Numeric, digits = 1): string {
  const n = toNumber(value);
  return n === null ? "—" : `${n.toFixed(digits)}%`;
}

/** Business date "2026-11-20" → "Nov 20, 2026". */
export function formatBusinessDate(
  isoDate: string | null | undefined,
  style: "short" | "long" = "long",
) {
  if (!isoDate) return "—";
  const [y, m, d] = isoDate.slice(0, 10).split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat(LOCALE, {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    ...(style === "long" ? { year: "numeric" } : {}),
  }).format(date);
}

/** Timestamp shown in business time: "Nov 20, 2026, 3:45 PM". */
export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat(LOCALE, {
    timeZone: BUSINESS_TIMEZONE,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

/** Time only, in business time: "3:45 PM". */
export function formatTime(value: string | Date | null | undefined): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat(LOCALE, {
    timeZone: BUSINESS_TIMEZONE,
    timeStyle: "short",
  }).format(new Date(value));
}

/** "CUSTOMER_CREDIT" → "Customer credit" for enum values without a specific label. */
export function humanize(value: string): string {
  const text = value.replaceAll("_", " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  CASH: "Cash",
  BANK_TRANSFER: "Bank transfer",
  MOBILE_MONEY: "Mobile money",
  CARD: "Card",
  CHEQUE: "Cheque",
  CUSTOMER_CREDIT: "Customer credit",
  OTHER: "Other",
};

export function paymentMethodLabel(method: string): string {
  return PAYMENT_METHOD_LABELS[method] ?? humanize(method);
}

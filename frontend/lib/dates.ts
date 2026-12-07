/**
 * Business-date helpers. Reports work on calendar dates ("YYYY-MM-DD") in the
 * business time zone, independent of the device's own time zone.
 */
import { BUSINESS_TIMEZONE } from "@/lib/format";

export type IsoDate = string;

/** Today's date in the business time zone. */
export function businessToday(now: Date = new Date(), timeZone = BUSINESS_TIMEZONE): IsoDate {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function toUtc(date: IsoDate): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function fromUtc(date: Date): IsoDate {
  return date.toISOString().slice(0, 10);
}

export function addDays(date: IsoDate, days: number): IsoDate {
  const d = toUtc(date);
  d.setUTCDate(d.getUTCDate() + days);
  return fromUtc(d);
}

export function startOfMonth(date: IsoDate): IsoDate {
  return `${date.slice(0, 7)}-01`;
}

export function endOfMonth(date: IsoDate): IsoDate {
  const d = toUtc(startOfMonth(date));
  d.setUTCMonth(d.getUTCMonth() + 1);
  d.setUTCDate(0);
  return fromUtc(d);
}

export function addMonths(date: IsoDate, months: number): IsoDate {
  const d = toUtc(startOfMonth(date));
  d.setUTCMonth(d.getUTCMonth() + months);
  return fromUtc(d);
}

export function daysBetween(from: IsoDate, to: IsoDate): number {
  return Math.round((toUtc(to).getTime() - toUtc(from).getTime()) / 86_400_000);
}

/** IsoDate ↔ a local Date at midnight, for the calendar picker. */
export function isoToLocalDate(date: IsoDate): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d);
}
export function localDateToIso(date: Date): IsoDate {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export interface DateRange {
  from: IsoDate;
  to: IsoDate;
}

export type RangePreset =
  "today" | "yesterday" | "last7" | "last30" | "thisMonth" | "lastMonth" | "last90" | "thisYear";

export const RANGE_PRESETS: Array<{ value: RangePreset; label: string }> = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "last7", label: "Last 7 days" },
  { value: "last30", label: "Last 30 days" },
  { value: "thisMonth", label: "This month" },
  { value: "lastMonth", label: "Last month" },
  { value: "last90", label: "Last 90 days" },
  { value: "thisYear", label: "This year" },
];

export function presetRange(preset: RangePreset, today: IsoDate = businessToday()): DateRange {
  switch (preset) {
    case "today":
      return { from: today, to: today };
    case "yesterday": {
      const y = addDays(today, -1);
      return { from: y, to: y };
    }
    case "last7":
      return { from: addDays(today, -6), to: today };
    case "last30":
      return { from: addDays(today, -29), to: today };
    case "last90":
      return { from: addDays(today, -89), to: today };
    case "thisMonth":
      return { from: startOfMonth(today), to: today };
    case "lastMonth": {
      const start = addMonths(today, -1);
      return { from: start, to: endOfMonth(start) };
    }
    case "thisYear":
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
  }
}

/** The preset a range corresponds to, if any (to highlight it in the picker). */
export function matchPreset(
  range: DateRange,
  today: IsoDate = businessToday(),
): RangePreset | null {
  return (
    RANGE_PRESETS.find(({ value }) => {
      const r = presetRange(value, today);
      return r.from === range.from && r.to === range.to;
    })?.value ?? null
  );
}

/** Sensible series grouping for a range length. */
export function defaultGroupBy(range: DateRange): "day" | "week" | "month" {
  const days = daysBetween(range.from, range.to) + 1;
  if (days <= 45) return "day";
  if (days <= 200) return "week";
  return "month";
}

/** UTC offset of a time zone on a date, as "+03:00". */
export function timeZoneOffset(date: IsoDate, timeZone = BUSINESS_TIMEZONE): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    timeZoneName: "longOffset",
  }).formatToParts(new Date(`${date}T12:00:00Z`));
  const name = parts.find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  const match = /GMT([+-]\d{2}:\d{2})/.exec(name);
  return match ? match[1] : "+00:00";
}

/**
 * Exact instants bounding a range of business days, for APIs that filter by
 * timestamp: from the first day's 00:00 to the last day's 23:59:59.999 in
 * business time.
 */
export function businessDayBounds(range: DateRange, timeZone = BUSINESS_TIMEZONE) {
  return {
    from: `${range.from}T00:00:00.000${timeZoneOffset(range.from, timeZone)}`,
    to: `${range.to}T23:59:59.999${timeZoneOffset(range.to, timeZone)}`,
  };
}

import { env } from '../config/env.js';

/**
 * Business-calendar helpers. "Today", document years and daily report
 * boundaries follow the store's time zone (env.BUSINESS_TIMEZONE), not the
 * server's, so a sale at 00:30 local time lands on the right day.
 */

function parts(date: Date, timeZone = env.BUSINESS_TIMEZONE) {
  const formatted = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type: string) => formatted.find((p) => p.type === type)?.value ?? '';
  return { year: get('year'), month: get('month'), day: get('day') };
}

/** Calendar date in the business time zone as YYYY-MM-DD. */
export function businessDate(date: Date = new Date()): string {
  const { year, month, day } = parts(date);
  return `${year}-${month}-${day}`;
}

export function businessYear(date: Date = new Date()): string {
  return parts(date).year;
}

/** Adds whole days to a YYYY-MM-DD date string. */
export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Formats a DATE column value (stored as UTC midnight) as YYYY-MM-DD. */
export function formatDateOnly(date: Date | null | undefined): string | null {
  return date ? date.toISOString().slice(0, 10) : null;
}

/** Parses YYYY-MM-DD (or a Date) into a UTC-midnight Date for DATE columns. */
export function toDateOnly(value: string | Date): Date {
  const iso = typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10);
  return new Date(`${iso}T00:00:00Z`);
}

/** Offset (ms) between the zone's wall clock and UTC at `instant`. */
function zoneOffsetMs(instant: Date, timeZone: string): number {
  const p = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);
  const get = (type: string) => Number(p.find((x) => x.type === type)?.value ?? 0);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/**
 * UTC instant at which business date `isoDate` (YYYY-MM-DD) starts in the
 * business time zone. Two passes handle daylight-saving transitions.
 */
export function businessDayStartUtc(isoDate: string, timeZone = env.BUSINESS_TIMEZONE): Date {
  const [y, m, d] = isoDate.split('-').map(Number) as [number, number, number];
  const wall = Date.UTC(y, m - 1, d);
  let guess = wall - zoneOffsetMs(new Date(wall), timeZone);
  guess = wall - zoneOffsetMs(new Date(guess), timeZone);
  return new Date(guess);
}

/** Half-open UTC range [start, end) covering business dates from..to inclusive. */
export function businessRangeUtc(from: string, to: string): { start: Date; end: Date } {
  return { start: businessDayStartUtc(from), end: businessDayStartUtc(addDays(to, 1)) };
}

/** First day of the business month containing `date` (YYYY-MM-01). */
export function businessMonthStart(date: Date = new Date()): string {
  return `${businessDate(date).slice(0, 7)}-01`;
}

/** Whole days between two YYYY-MM-DD dates (to − from). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

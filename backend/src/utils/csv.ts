/**
 * Minimal RFC 4180 CSV support for product import/export (Excel compatible).
 * Handles quoted fields, escaped quotes (""), commas/newlines inside quotes,
 * CRLF/LF line endings and a UTF-8 BOM.
 */

export class CsvParseError extends Error {
  constructor(
    message: string,
    public readonly line: number,
  ) {
    super(message);
    this.name = 'CsvParseError';
  }
}

/** Parses CSV text into rows of string cells. */
export function parseCsv(text: string): string[][] {
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let line = 1;

  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    if (inQuotes) {
      if (char === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (char === '\n') line += 1;
        field += char;
      }
      continue;
    }
    if (char === '"') {
      if (field.length > 0)
        throw new CsvParseError('Unexpected quote inside an unquoted field', line);
      inQuotes = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && input[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      line += 1;
    } else {
      field += char;
    }
  }
  if (inQuotes) throw new CsvParseError('Unterminated quoted field', line);
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  // Drop completely empty lines.
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

/**
 * Parses CSV with a header row into objects keyed by header name
 * (headers are trimmed; matching is exact).
 */
export function parseCsvWithHeader(text: string): Array<Record<string, string>> {
  const [header, ...rows] = parseCsv(text);
  if (!header) return [];
  const keys = header.map((h) => h.trim());
  return rows.map((cells) => {
    const record: Record<string, string> = {};
    keys.forEach((key, index) => {
      if (key) record[key] = (cells[index] ?? '').trim();
    });
    return record;
  });
}

const NEEDS_QUOTES = /[",\r\n]/;
// Cells starting with these could be executed as formulas by spreadsheet apps.
const FORMULA_START = /^[=+\-@\t\r]/;

function escapeCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text = value instanceof Date ? value.toISOString() : String(value);
  if (FORMULA_START.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) text = `'${text}`;
  return NEEDS_QUOTES.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Serialises objects to CSV using the given column order. */
export function toCsv<T extends Record<string, unknown>>(
  columns: readonly (keyof T & string)[],
  rows: T[],
): string {
  const lines = [columns.join(',')];
  for (const row of rows) lines.push(columns.map((column) => escapeCell(row[column])).join(','));
  return `${lines.join('\r\n')}\r\n`;
}

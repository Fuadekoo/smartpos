import { describe, expect, it } from 'vitest';
import { CsvParseError, parseCsv, parseCsvWithHeader, toCsv } from '../../src/utils/csv.js';

describe('csv', () => {
  it('parses quoted fields, escaped quotes, embedded commas/newlines and CRLF', () => {
    const text = 'a,b,c\r\n"x, y","say ""hi""","multi\nline"\r\n1,,3\n';
    expect(parseCsv(text)).toEqual([
      ['a', 'b', 'c'],
      ['x, y', 'say "hi"', 'multi\nline'],
      ['1', '', '3'],
    ]);
  });

  it('strips a UTF-8 BOM and skips blank lines', () => {
    expect(parseCsv('﻿name\n\nMilk\n')).toEqual([['name'], ['Milk']]);
  });

  it('maps rows to objects by header', () => {
    expect(parseCsvWithHeader(' sku , name\nA1,Milk\nA2')).toEqual([
      { sku: 'A1', name: 'Milk' },
      { sku: 'A2', name: '' },
    ]);
  });

  it('reports malformed input with a line number', () => {
    expect(() => parseCsv('a\n"unterminated')).toThrow(CsvParseError);
    try {
      parseCsv('a,b\nx"y,z');
    } catch (error) {
      expect((error as CsvParseError).line).toBe(2);
    }
  });

  it('round-trips through toCsv and neutralises spreadsheet formulas', () => {
    const rows = [{ name: 'Oil, 3L', note: 'He said "ok"', formula: '=SUM(A1)', negative: '-5' }];
    const csv = toCsv(['name', 'note', 'formula', 'negative'], rows);
    const [, parsed] = parseCsv(csv);
    expect(parsed).toEqual(['Oil, 3L', 'He said "ok"', "'=SUM(A1)", '-5']);
  });
});

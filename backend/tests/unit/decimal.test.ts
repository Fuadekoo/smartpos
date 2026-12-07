import { describe, expect, it } from 'vitest';
import {
  allocateProportionally,
  Decimal,
  formatMoney,
  percentOf,
  roundMoney,
  sum,
  toDecimal,
} from '../../src/utils/decimal.js';

describe('decimal money helpers', () => {
  it('avoids floating point errors', () => {
    // 0.1 + 0.2 === 0.30000000000000004 in JS numbers
    expect(sum(['0.1', '0.2']).toString()).toBe('0.3');
    expect(toDecimal('19.99').times(3).toString()).toBe('59.97');
  });

  it('rounds half-up to 2 decimal places', () => {
    expect(roundMoney('2.345').toFixed(2)).toBe('2.35');
    expect(roundMoney('2.344').toFixed(2)).toBe('2.34');
    expect(roundMoney('-2.345').toFixed(2)).toBe('-2.35');
    expect(formatMoney('10')).toBe('10.00');
  });

  it('computes percentages exactly', () => {
    expect(percentOf('199.99', '15').toString()).toBe('29.9985');
    expect(roundMoney(percentOf('199.99', '15')).toFixed(2)).toBe('30.00');
  });

  it('rejects non-finite numbers', () => {
    expect(() => toDecimal(Number.NaN)).toThrow(TypeError);
    expect(() => toDecimal(Number.POSITIVE_INFINITY)).toThrow(TypeError);
  });

  it('allocates a discount across lines without losing a cent', () => {
    const parts = allocateProportionally('10.00', ['33.33', '33.33', '33.34']);
    expect(sum(parts).toFixed(2)).toBe('10.00');
    expect(parts.map((p) => p.toFixed(2))).toEqual(['3.33', '3.33', '3.34']);

    const uneven = allocateProportionally('1.00', ['1', '1', '1']);
    expect(sum(uneven).toFixed(2)).toBe('1.00');
    expect(uneven.every((p) => p.greaterThanOrEqualTo('0.33'))).toBe(true);
  });

  it('handles zero weights and empty input', () => {
    expect(allocateProportionally('5', [])).toEqual([]);
    const parts = allocateProportionally('5', ['0', '0']);
    expect(parts.map((p) => p.toFixed(2))).toEqual(['5.00', '0.00']);
  });

  it('serialises to JSON as a string (never a lossy number)', () => {
    expect(JSON.stringify({ total: new Decimal('1234567890.12') })).toBe(
      '{"total":"1234567890.12"}',
    );
  });
});

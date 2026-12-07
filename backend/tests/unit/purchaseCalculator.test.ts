import { describe, expect, it } from 'vitest';
import {
  calculatePurchase,
  proportionalValue,
} from '../../src/services/purchaseCalculator.service.js';
import { sum, toDecimal } from '../../src/utils/decimal.js';

const m = (d: { toFixed(n: number): string }) => d.toFixed(2);

describe('calculatePurchase', () => {
  it('computes line tax and totals', () => {
    const p = calculatePurchase([
      { quantity: '24', unitCost: '22.00', taxRate: '15' },
      { quantity: '50', unitCost: '120.00', discountAmount: '100', taxRate: '0' },
    ]);
    expect(m(p.lines[0]!.net)).toBe('528.00');
    expect(m(p.lines[0]!.taxAmount)).toBe('79.20');
    expect(m(p.lines[1]!.net)).toBe('5900.00');
    expect(m(p.subtotal)).toBe('6428.00');
    expect(m(p.taxTotal)).toBe('79.20');
    expect(m(p.grandTotal)).toBe('6507.20');
  });

  it('allocates shipping and order discount into landed unit cost (excluding VAT)', () => {
    const p = calculatePurchase(
      [
        { quantity: '10', unitCost: '30.00', taxRate: '15' }, // net 300
        { quantity: '10', unitCost: '70.00', taxRate: '15' }, // net 700
      ],
      { shippingCost: '50', otherCharges: '50', discountAmount: '20' },
    );
    expect(
      p.lines.map((l) => [
        m(l.allocatedCharges),
        m(l.allocatedDiscount),
        l.landedUnitCost.toFixed(4),
      ]),
    ).toEqual([
      ['30.00', '6.00', '32.4000'],
      ['70.00', '14.00', '75.6000'],
    ]);
    // Σ net + Σ tax + charges − discount
    expect(m(p.grandTotal)).toBe('1230.00');
    expect(m(sum(p.lines.map((l) => l.payable)))).toBe('1230.00');
  });

  it('rejects impossible discounts', () => {
    expect(() =>
      calculatePurchase([{ quantity: '1', unitCost: '10', discountAmount: '11' }]),
    ).toThrow();
    expect(() =>
      calculatePurchase([{ quantity: '1', unitCost: '10' }], { discountAmount: '10.01' }),
    ).toThrow();
    expect(() => calculatePurchase([])).toThrow();
  });
});

describe('proportionalValue', () => {
  it('splits partial deliveries so they sum exactly to the line amount', () => {
    const amount = '100.00';
    const parts = [
      proportionalValue(amount, '3', '0', '1'),
      proportionalValue(amount, '3', '1', '1'),
      proportionalValue(amount, '3', '2', '1'),
    ];
    expect(parts.map(m)).toEqual(['33.33', '33.34', '33.33']);
    expect(m(sum(parts))).toBe('100.00');
    expect(m(proportionalValue('10', '4', '0', '4'))).toBe('10.00');
    expect(m(proportionalValue(toDecimal('0'), '5', '0', '2'))).toBe('0.00');
  });
});

import { describe, expect, it } from 'vitest';
import { allocatePayments, calculateSale } from '../../src/services/saleCalculator.service.js';
import { AppError } from '../../src/utils/AppError.js';
import { toDecimal } from '../../src/utils/decimal.js';

const money = (d: { toFixed(n: number): string }) => d.toFixed(2);

describe('calculateSale', () => {
  it('adds exclusive tax per line and sums exactly', () => {
    const result = calculateSale(
      [
        { quantity: '3', unitPrice: '19.99', taxRate: '15' },
        { quantity: '1.25', unitPrice: '145.00', taxRate: '0' },
      ],
      { pricesIncludeTax: false },
    );
    expect(money(result.lines[0]!.lineSubtotal)).toBe('59.97');
    expect(money(result.lines[0]!.taxAmount)).toBe('9.00'); // 8.9955 → 9.00
    expect(money(result.lines[1]!.lineSubtotal)).toBe('181.25');
    expect(money(result.subtotal)).toBe('241.22');
    expect(money(result.taxTotal)).toBe('9.00');
    expect(money(result.grandTotal)).toBe('250.22');
    expect(
      result.taxBreakdown.map((t) => [
        t.rate.toString(),
        money(t.taxableAmount),
        money(t.taxAmount),
      ]),
    ).toEqual([
      ['0', '181.25', '0.00'],
      ['15', '59.97', '9.00'],
    ]);
  });

  it('extracts tax from tax-inclusive prices without changing what the customer pays', () => {
    const result = calculateSale([{ quantity: '2', unitPrice: '115.00', taxRate: '15' }], {
      pricesIncludeTax: true,
    });
    expect(money(result.grandTotal)).toBe('230.00');
    expect(money(result.taxableAmount)).toBe('200.00');
    expect(money(result.taxTotal)).toBe('30.00');
  });

  it('applies item and order discounts, allocating the order discount to the cent', () => {
    const result = calculateSale(
      [
        {
          quantity: '1',
          unitPrice: '100.00',
          taxRate: '15',
          discount: { type: 'PERCENTAGE', value: '10' },
        },
        {
          quantity: '1',
          unitPrice: '50.00',
          taxRate: '15',
          discount: { type: 'FIXED', value: '5' },
        },
        { quantity: '1', unitPrice: '33.33', taxRate: '15' },
      ],
      { pricesIncludeTax: false, orderDiscount: { type: 'FIXED', value: '10' } },
    );
    expect(money(result.itemDiscountTotal)).toBe('15.00');
    expect(money(result.orderDiscountAmount)).toBe('10.00');
    expect(money(result.lines.reduce((s, l) => s.plus(l.orderDiscount), toDecimal(0)))).toBe(
      '10.00',
    );
    expect(money(result.discountTotal)).toBe('25.00');
    const net = result.lines.reduce((s, l) => s.plus(l.netAmount), toDecimal(0));
    expect(money(net)).toBe('158.33'); // 183.33 − 25
    expect(money(result.grandTotal)).toBe(
      money(result.lines.reduce((s, l) => s.plus(l.lineTotal), toDecimal(0))),
    );
  });

  it('caps fixed discounts at the line value and rejects invalid percentages', () => {
    const capped = calculateSale(
      [{ quantity: '1', unitPrice: '10', taxRate: '0', discount: { type: 'FIXED', value: '25' } }],
      {
        pricesIncludeTax: false,
      },
    );
    expect(money(capped.grandTotal)).toBe('0.00');
    expect(() =>
      calculateSale(
        [
          {
            quantity: '1',
            unitPrice: '10',
            taxRate: '0',
            discount: { type: 'PERCENTAGE', value: '150' },
          },
        ],
        {
          pricesIncludeTax: false,
        },
      ),
    ).toThrow(AppError);
  });
});

describe('allocatePayments', () => {
  const total = toDecimal('250.22');

  it('returns change on over-tendered cash', () => {
    const result = allocatePayments(total, [{ method: 'CASH', amount: '300' }]);
    expect(money(result.amountPaid)).toBe('250.22');
    expect(money(result.changeDue)).toBe('49.78');
    expect(result.tenders[0]).toMatchObject({ method: 'CASH' });
    expect(money(result.tenders[0]!.tendered)).toBe('300.00');
  });

  it('splits across mobile money and cash, applying non-cash first', () => {
    const result = allocatePayments(total, [
      { method: 'CASH', amount: '100' },
      { method: 'MOBILE_MONEY', amount: '200', reference: 'TX123', provider: 'telebirr' },
    ]);
    expect(result.tenders.map((t) => [t.method, money(t.applied)])).toEqual([
      ['MOBILE_MONEY', '200.00'],
      ['CASH', '50.22'],
    ]);
    expect(money(result.changeDue)).toBe('49.78');
  });

  it('charges the remainder to customer credit', () => {
    const result = allocatePayments(total, [
      { method: 'CASH', amount: '50' },
      { method: 'CUSTOMER_CREDIT', amount: '200.22' },
    ]);
    expect(money(result.amountPaid)).toBe('50.00');
    expect(money(result.creditAmount)).toBe('200.22');
  });

  it('rejects underpayment, non-cash overpayment and missing references', () => {
    const code = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        return (e as AppError).code;
      }
      return 'NO_ERROR';
    };
    expect(code(() => allocatePayments(total, [{ method: 'CASH', amount: '100' }]))).toBe(
      'INSUFFICIENT_PAYMENT',
    );
    expect(code(() => allocatePayments(total, [{ method: 'CARD', amount: '300' }]))).toBe(
      'OVERPAYMENT',
    );
    expect(
      code(() => allocatePayments(total, [{ method: 'BANK_TRANSFER', amount: '250.22' }])),
    ).toBe('PAYMENT_REFERENCE_REQUIRED');
    expect(
      code(() =>
        allocatePayments(total, [
          { method: 'CARD', amount: '250.22' },
          { method: 'CASH', amount: '10' },
        ]),
      ),
    ).toBe('OVERPAYMENT');
  });

  it('accepts a zero total with no payments', () => {
    expect(money(allocatePayments(toDecimal(0), []).amountPaid)).toBe('0.00');
  });
});

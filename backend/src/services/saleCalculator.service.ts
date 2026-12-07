/**
 * Sale totals — a pure, deterministic calculation shared by quotes, carts,
 * checkout and receipts. All money is Decimal, rounded half-up to 2 dp at the
 * line level, so totals always equal the sum of their lines.
 *
 * Per line:
 *   lineSubtotal   = round(quantity × unitPrice)
 *   itemDiscount   = PERCENTAGE: round(lineSubtotal × v%) | FIXED: min(v, lineSubtotal)
 *   orderDiscount  = allocated across lines proportionally (exact to the cent)
 *   net            = lineSubtotal − itemDiscount − allocatedOrderDiscount
 *   tax (exclusive)= round(net × rate%)                   lineTotal = net + tax
 *   tax (inclusive)= net − round(net ÷ (1 + rate%))       lineTotal = net
 */
import type { DiscountType } from '../generated/prisma/client.js';
import { AppError } from '../utils/AppError.js';
import {
  allocateProportionally,
  Decimal,
  minDecimal,
  ONE_HUNDRED,
  percentOf,
  roundMoney,
  sum,
  toDecimal,
  ZERO,
  type DecimalInput,
} from '../utils/decimal.js';

export interface DiscountInput {
  type: DiscountType;
  value: DecimalInput;
}

export interface CalculatorLine {
  quantity: DecimalInput;
  unitPrice: DecimalInput;
  taxRate: DecimalInput;
  discount?: DiscountInput | null;
}

export interface CalculatedLine {
  quantity: Decimal;
  unitPrice: Decimal;
  taxRate: Decimal;
  lineSubtotal: Decimal;
  itemDiscount: Decimal;
  orderDiscount: Decimal;
  discountAmount: Decimal; // item + allocated order discount
  netAmount: Decimal; // after discounts (incl. tax when prices include tax)
  taxableAmount: Decimal;
  taxAmount: Decimal;
  lineTotal: Decimal; // what the customer pays for this line
}

export interface CalculatedTotals {
  lines: CalculatedLine[];
  subtotal: Decimal;
  itemDiscountTotal: Decimal;
  orderDiscountAmount: Decimal;
  discountTotal: Decimal;
  taxableAmount: Decimal;
  taxTotal: Decimal;
  grandTotal: Decimal;
  taxBreakdown: Array<{ rate: Decimal; taxableAmount: Decimal; taxAmount: Decimal }>;
}

function discountAmount(base: Decimal, discount: DiscountInput | null | undefined): Decimal {
  if (!discount) return ZERO;
  const value = toDecimal(discount.value);
  if (value.isNegative()) throw AppError.badRequest('Discount cannot be negative');
  if (discount.type === 'PERCENTAGE') {
    if (value.greaterThan(ONE_HUNDRED))
      throw AppError.badRequest('Percentage discount cannot exceed 100%');
    return roundMoney(percentOf(base, value));
  }
  return minDecimal(roundMoney(value), base);
}

export function calculateSale(
  lines: CalculatorLine[],
  options: { orderDiscount?: DiscountInput | null; pricesIncludeTax: boolean },
): CalculatedTotals {
  const prepared = lines.map((line) => {
    const quantity = toDecimal(line.quantity);
    const unitPrice = toDecimal(line.unitPrice);
    const taxRate = toDecimal(line.taxRate);
    const lineSubtotal = roundMoney(quantity.times(unitPrice));
    const itemDiscount = discountAmount(lineSubtotal, line.discount);
    return {
      quantity,
      unitPrice,
      taxRate,
      lineSubtotal,
      itemDiscount,
      afterItem: lineSubtotal.minus(itemDiscount),
    };
  });

  const afterItemsTotal = sum(prepared.map((p) => p.afterItem));
  const orderDiscountAmount = discountAmount(afterItemsTotal, options.orderDiscount);
  const allocations = allocateProportionally(
    orderDiscountAmount,
    prepared.map((p) => p.afterItem),
  );

  const calculated: CalculatedLine[] = prepared.map((p, index) => {
    const orderDiscount = allocations[index] ?? ZERO;
    const netAmount = p.afterItem.minus(orderDiscount);
    let taxAmount: Decimal;
    let taxableAmount: Decimal;
    let lineTotal: Decimal;
    if (options.pricesIncludeTax) {
      taxableAmount = roundMoney(
        netAmount.dividedBy(ONE_HUNDRED.plus(p.taxRate).dividedBy(ONE_HUNDRED)),
      );
      taxAmount = netAmount.minus(taxableAmount);
      lineTotal = netAmount;
    } else {
      taxableAmount = netAmount;
      taxAmount = roundMoney(percentOf(netAmount, p.taxRate));
      lineTotal = netAmount.plus(taxAmount);
    }
    return {
      quantity: p.quantity,
      unitPrice: p.unitPrice,
      taxRate: p.taxRate,
      lineSubtotal: p.lineSubtotal,
      itemDiscount: p.itemDiscount,
      orderDiscount,
      discountAmount: p.itemDiscount.plus(orderDiscount),
      netAmount,
      taxableAmount,
      taxAmount,
      lineTotal,
    };
  });

  const breakdown = new Map<
    string,
    { rate: Decimal; taxableAmount: Decimal; taxAmount: Decimal }
  >();
  for (const line of calculated) {
    const k = line.taxRate.toString();
    const entry = breakdown.get(k) ?? { rate: line.taxRate, taxableAmount: ZERO, taxAmount: ZERO };
    entry.taxableAmount = entry.taxableAmount.plus(line.taxableAmount);
    entry.taxAmount = entry.taxAmount.plus(line.taxAmount);
    breakdown.set(k, entry);
  }

  const itemDiscountTotal = sum(calculated.map((l) => l.itemDiscount));
  return {
    lines: calculated,
    subtotal: sum(calculated.map((l) => l.lineSubtotal)),
    itemDiscountTotal,
    orderDiscountAmount,
    discountTotal: itemDiscountTotal.plus(orderDiscountAmount),
    taxableAmount: sum(calculated.map((l) => l.taxableAmount)),
    taxTotal: sum(calculated.map((l) => l.taxAmount)),
    grandTotal: sum(calculated.map((l) => l.lineTotal)),
    taxBreakdown: [...breakdown.values()].sort((a, b) => a.rate.comparedTo(b.rate)),
  };
}

// --- Payments -------------------------------------------------------------------

export type TenderMethod =
  'CASH' | 'BANK_TRANSFER' | 'MOBILE_MONEY' | 'CARD' | 'CHEQUE' | 'CUSTOMER_CREDIT' | 'OTHER';

export interface TenderInput {
  method: TenderMethod;
  /** Amount handed over. For CASH it may exceed what is due (change is returned). */
  amount: DecimalInput;
  reference?: string | null | undefined;
  provider?: string | null | undefined;
  /** Internal only: the gateway card payment this CARD tender settles. */
  cardPaymentId?: string | null | undefined;
}

export interface AppliedTender {
  method: TenderMethod;
  applied: Decimal;
  tendered: Decimal;
  change: Decimal;
  reference: string | null;
  provider: string | null;
  cardPaymentId: string | null;
}

export interface PaymentAllocation {
  tenders: AppliedTender[];
  amountPaid: Decimal; // money actually received (excludes customer credit)
  creditAmount: Decimal; // charged to the customer's account
  changeDue: Decimal;
}

const REFERENCE_REQUIRED: TenderMethod[] = ['BANK_TRANSFER', 'MOBILE_MONEY'];

/**
 * Applies tenders to the amount due. Non-cash tenders are applied first and
 * may never exceed what is due; cash covers the rest and may be over-tendered
 * (change). Customer credit charges any remainder to the customer's account.
 * The sum applied must equal the total exactly.
 */
export function allocatePayments(total: Decimal, tenders: TenderInput[]): PaymentAllocation {
  for (const tender of tenders) {
    const amount = toDecimal(tender.amount);
    if (amount.lessThanOrEqualTo(0))
      throw AppError.badRequest('Payment amounts must be greater than zero');
    if (amount.decimalPlaces() > 2)
      throw AppError.badRequest('Payment amounts support at most 2 decimal places');
    if (REFERENCE_REQUIRED.includes(tender.method) && !tender.reference?.trim()) {
      throw AppError.unprocessable(
        'PAYMENT_REFERENCE_REQUIRED',
        `${tender.method} payments require a transaction reference`,
      );
    }
  }

  const order = (t: TenderInput) =>
    t.method === 'CASH' ? 2 : t.method === 'CUSTOMER_CREDIT' ? 1 : 0;
  const sorted = [...tenders].sort((a, b) => order(a) - order(b));
  let remaining = total;
  const applied: AppliedTender[] = [];
  let creditAmount = ZERO;

  for (const tender of sorted) {
    const amount = toDecimal(tender.amount);
    const base = {
      reference: tender.reference?.trim() || null,
      provider: tender.provider?.trim() || null,
      cardPaymentId: tender.cardPaymentId ?? null,
    };
    if (tender.method === 'CASH') {
      const use = minDecimal(amount, remaining);
      applied.push({
        method: 'CASH',
        applied: use,
        tendered: amount,
        change: amount.minus(use),
        ...base,
      });
      remaining = remaining.minus(use);
    } else {
      if (amount.greaterThan(remaining)) {
        throw AppError.unprocessable(
          'OVERPAYMENT',
          `${tender.method} payment exceeds the amount due`,
          {
            amountDue: remaining.toFixed(2),
            method: tender.method,
          },
        );
      }
      applied.push({
        method: tender.method,
        applied: amount,
        tendered: amount,
        change: ZERO,
        ...base,
      });
      remaining = remaining.minus(amount);
      if (tender.method === 'CUSTOMER_CREDIT') creditAmount = creditAmount.plus(amount);
    }
  }

  if (remaining.greaterThan(0)) {
    throw AppError.unprocessable('INSUFFICIENT_PAYMENT', 'Payments do not cover the total', {
      total: total.toFixed(2),
      outstanding: remaining.toFixed(2),
    });
  }
  // A cash tender that ended up applying nothing (e.g. card covered it all) is pure change: drop it.
  const tendersUsed = applied.filter((t) => t.applied.greaterThan(0));
  const changeDue = sum(applied.map((t) => t.change));
  if (tendersUsed.length !== applied.length && changeDue.greaterThan(0)) {
    throw AppError.unprocessable('OVERPAYMENT', 'Cash was tendered but nothing remained to pay');
  }
  return {
    tenders: tendersUsed,
    amountPaid: sum(
      tendersUsed.filter((t) => t.method !== 'CUSTOMER_CREDIT').map((t) => t.applied),
    ),
    creditAmount,
    changeDue,
  };
}

/**
 * Purchase order totals and landed cost — pure and deterministic.
 *
 * Per line:  gross = round(qty × unitCost); net = gross − lineDiscount;
 *            tax = round(net × rate%); total = net + tax
 * Order-level shipping/other charges and the order discount are allocated
 * across lines in proportion to net value (exact to the cent), giving:
 *            landedNet   = net + allocatedCharges − allocatedDiscount
 *            landedUnit  = landedNet ÷ qty          (inventory cost, excludes VAT)
 *            payable     = landedNet + tax          (what we owe for the line)
 * grandTotal = Σ payable = Σ net + Σ tax + shipping + other − orderDiscount.
 *
 * Lines bought in packages (e.g. 5 crates × 480.00) pass the exact package
 * value as `gross`, so the line value never drifts because the per-base-unit
 * cost had to be rounded to 4 dp (quantity/unitCost stay in base units).
 *
 * Partial receipts/returns use cumulative rounding, so the values of several
 * partial deliveries always add up exactly to the line's payable amount.
 */
import { AppError } from '../utils/AppError.js';
import {
  allocateProportionally,
  Decimal,
  percentOf,
  roundCost,
  roundMoney,
  sum,
  toDecimal,
  ZERO,
  type DecimalInput,
} from '../utils/decimal.js';

export interface PurchaseLineInput {
  quantity: DecimalInput;
  unitCost: DecimalInput;
  discountAmount?: DecimalInput | null | undefined;
  taxRate?: DecimalInput | null | undefined;
  /** Exact line value before discount; defaults to round(quantity × unitCost). */
  gross?: DecimalInput | null | undefined;
}

export interface PurchaseCharges {
  shippingCost?: DecimalInput | null | undefined;
  otherCharges?: DecimalInput | null | undefined;
  discountAmount?: DecimalInput | null | undefined; // order-level discount
}

export interface CalculatedPurchaseLine {
  quantity: Decimal;
  unitCost: Decimal;
  gross: Decimal;
  discountAmount: Decimal;
  net: Decimal;
  taxRate: Decimal;
  taxAmount: Decimal;
  lineTotal: Decimal;
  allocatedCharges: Decimal;
  allocatedDiscount: Decimal;
  landedNet: Decimal;
  landedUnitCost: Decimal;
  payable: Decimal;
}

export interface CalculatedPurchase {
  lines: CalculatedPurchaseLine[];
  subtotal: Decimal; // Σ net
  lineDiscountTotal: Decimal;
  orderDiscount: Decimal;
  taxTotal: Decimal;
  shippingCost: Decimal;
  otherCharges: Decimal;
  grandTotal: Decimal;
}

export function calculatePurchase(
  lines: PurchaseLineInput[],
  charges: PurchaseCharges = {},
): CalculatedPurchase {
  if (lines.length === 0) throw AppError.badRequest('A purchase needs at least one line');
  const prepared = lines.map((line, index) => {
    const quantity = toDecimal(line.quantity);
    const unitCost = toDecimal(line.unitCost);
    if (quantity.lessThanOrEqualTo(0))
      throw AppError.badRequest(`Line ${index + 1}: quantity must be greater than zero`);
    if (unitCost.isNegative())
      throw AppError.badRequest(`Line ${index + 1}: unit cost cannot be negative`);
    const gross = roundMoney(line.gross ?? quantity.times(unitCost));
    const discountAmount = roundMoney(line.discountAmount ?? 0);
    if (discountAmount.greaterThan(gross)) {
      throw AppError.badRequest(`Line ${index + 1}: discount cannot exceed the line value`);
    }
    const net = gross.minus(discountAmount);
    const taxRate = toDecimal(line.taxRate ?? 0);
    const taxAmount = roundMoney(percentOf(net, taxRate));
    return {
      quantity,
      unitCost,
      gross,
      discountAmount,
      net,
      taxRate,
      taxAmount,
      lineTotal: net.plus(taxAmount),
    };
  });

  const shippingCost = roundMoney(charges.shippingCost ?? 0);
  const otherCharges = roundMoney(charges.otherCharges ?? 0);
  const orderDiscount = roundMoney(charges.discountAmount ?? 0);
  const subtotal = sum(prepared.map((p) => p.net));
  if (orderDiscount.greaterThan(subtotal.plus(shippingCost).plus(otherCharges))) {
    throw AppError.badRequest('Order discount cannot exceed the order value');
  }

  const weights = prepared.map((p) => p.net);
  const chargeShares = allocateProportionally(shippingCost.plus(otherCharges), weights);
  const discountShares = allocateProportionally(orderDiscount, weights);

  const calculated = prepared.map((p, index) => {
    const allocatedCharges = chargeShares[index] ?? ZERO;
    const allocatedDiscount = discountShares[index] ?? ZERO;
    const landedNet = p.net.plus(allocatedCharges).minus(allocatedDiscount);
    if (landedNet.isNegative())
      throw AppError.badRequest('Order discount makes a line value negative');
    return {
      ...p,
      allocatedCharges,
      allocatedDiscount,
      landedNet,
      landedUnitCost: roundCost(landedNet.dividedBy(p.quantity)),
      payable: landedNet.plus(p.taxAmount),
    };
  });

  return {
    lines: calculated,
    subtotal,
    lineDiscountTotal: sum(calculated.map((l) => l.discountAmount)),
    orderDiscount,
    taxTotal: sum(calculated.map((l) => l.taxAmount)),
    shippingCost,
    otherCharges,
    grandTotal: sum(calculated.map((l) => l.payable)),
  };
}

/**
 * Value of moving `quantity` more units of a line whose full `amount` covers
 * `ordered` units, given `alreadyMoved` units before. Cumulative rounding makes
 * successive partial movements sum exactly to `amount`.
 */
export function proportionalValue(
  amount: DecimalInput,
  ordered: DecimalInput,
  alreadyMoved: DecimalInput,
  quantity: DecimalInput,
): Decimal {
  const total = toDecimal(amount);
  const whole = toDecimal(ordered);
  const before = toDecimal(alreadyMoved);
  const after = before.plus(quantity);
  return roundMoney(total.times(after).dividedBy(whole)).minus(
    roundMoney(total.times(before).dividedBy(whole)),
  );
}

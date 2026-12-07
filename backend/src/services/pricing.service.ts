import type { PriceType } from '../generated/prisma/client.js';
import { Decimal, roundMoney, toDecimal, type DecimalInput } from '../utils/decimal.js';

/**
 * Price resolution — pure and deterministic so the POS (Phase 6) and price
 * previews always agree. Prices are never taken from the client.
 *
 * Rules:
 *  1. A rule applies when it is active, inside its date window, for this
 *     branch (or all branches), the quantity reaches its minQuantity, and —
 *     for MEMBER prices — the customer is a member.
 *  2. For each price type, branch-specific rules override all-branch rules.
 *  3. Base price = a RETAIL rule with minQuantity <= 1 (a branch/list price
 *     override, which may be higher or lower), otherwise Product.sellingPrice.
 *  4. Offers = tiered RETAIL rules (minQuantity > 1), WHOLESALE, SPECIAL and
 *     MEMBER rules, plus the product's own wholesale price.
 *  5. The customer gets the lowest of base and offers.
 */

export interface PricedProduct {
  id: string;
  sellingPrice: DecimalInput;
  wholesalePrice: DecimalInput | null;
  wholesaleMinQty: DecimalInput | null;
}

export interface PriceRule {
  id: string;
  priceType: PriceType;
  price: DecimalInput;
  minQuantity: DecimalInput;
  branchId: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  isActive: boolean;
}

export interface PriceContext {
  quantity: DecimalInput;
  branchId?: string | null | undefined;
  isMember?: boolean;
  at?: Date;
}

export interface ResolvedPrice {
  unitPrice: Decimal;
  priceType: PriceType;
  source: 'BASE' | 'WHOLESALE' | 'PRICE_LIST';
  priceListId: string | null;
}

interface Candidate extends ResolvedPrice {
  /** Lower wins; ties broken by preferring list prices over base. */
  order: number;
}

function applicable(
  rule: PriceRule,
  ctx: Required<Omit<PriceContext, 'branchId'>> & { branchId: string | null },
): boolean {
  if (!rule.isActive) return false;
  if (rule.startsAt && rule.startsAt > ctx.at) return false;
  if (rule.endsAt && rule.endsAt <= ctx.at) return false;
  if (rule.branchId && rule.branchId !== ctx.branchId) return false;
  if (toDecimal(ctx.quantity).lessThan(toDecimal(rule.minQuantity))) return false;
  if (rule.priceType === 'MEMBER' && !ctx.isMember) return false;
  return true;
}

export function resolveUnitPrice(
  product: PricedProduct,
  rules: PriceRule[],
  context: PriceContext,
): ResolvedPrice {
  const ctx = {
    quantity: context.quantity,
    branchId: context.branchId ?? null,
    isMember: context.isMember ?? false,
    at: context.at ?? new Date(),
  };

  const matching = rules.filter((rule) => applicable(rule, ctx));
  // Rule 2: branch-specific rules shadow all-branch rules of the same type.
  const typesWithBranchRule = new Set(matching.filter((r) => r.branchId).map((r) => r.priceType));
  const effective = matching.filter((r) => r.branchId || !typesWithBranchRule.has(r.priceType));

  const toCandidate = (rule: PriceRule, order: number): Candidate => ({
    unitPrice: toDecimal(rule.price),
    priceType: rule.priceType,
    source: 'PRICE_LIST',
    priceListId: rule.id,
    order,
  });

  // Rule 3: base price.
  const baseOverrides = effective.filter(
    (r) => r.priceType === 'RETAIL' && toDecimal(r.minQuantity).lessThanOrEqualTo(1),
  );
  const base: Candidate = baseOverrides.length
    ? baseOverrides
        .map((r) => toCandidate(r, 1))
        .reduce((a, b) => (b.unitPrice.lessThan(a.unitPrice) ? b : a))
    : {
        unitPrice: toDecimal(product.sellingPrice),
        priceType: 'RETAIL',
        source: 'BASE',
        priceListId: null,
        order: 2,
      };

  // Rule 4: offers.
  const offers: Candidate[] = effective
    .filter((r) => !(r.priceType === 'RETAIL' && toDecimal(r.minQuantity).lessThanOrEqualTo(1)))
    .map((r) => toCandidate(r, 0));
  if (
    product.wholesalePrice !== null &&
    product.wholesaleMinQty !== null &&
    toDecimal(ctx.quantity).greaterThanOrEqualTo(toDecimal(product.wholesaleMinQty))
  ) {
    offers.push({
      unitPrice: toDecimal(product.wholesalePrice),
      priceType: 'WHOLESALE',
      source: 'WHOLESALE',
      priceListId: null,
      order: 1,
    });
  }

  // Rule 5: lowest price wins.
  const best = [base, ...offers].reduce((a, b) => {
    const cmp = b.unitPrice.comparedTo(a.unitPrice);
    return cmp < 0 || (cmp === 0 && b.order < a.order) ? b : a;
  });
  const { order: _order, ...result } = best;
  return result;
}

export interface SellablePackaging {
  /** Base units in one package. */
  factor: DecimalInput;
  /** The store's price for one whole package; null = unit price × factor. */
  sellingPrice: DecimalInput | null;
}

export interface ResolvedPackagePrice {
  /** Price of ONE whole package. */
  packagePrice: Decimal;
  priceType: PriceType;
  source: ResolvedPrice['source'] | 'PACKAGE';
  priceListId: string | null;
}

/**
 * Price of one package (crate, carton…) when `packages` of them are sold.
 *
 * Rules:
 *  - Quantity thresholds (tiered RETAIL, WHOLESALE, the product's wholesale
 *    minimum) are measured in BASE units: 2 crates of 24 count as 48.
 *  - No package price set: the resolved unit price (including any offer) × factor.
 *  - A package price set by the store replaces the product's base/list retail
 *    price, because it is a deliberate price for the whole pack. Offers aimed at
 *    the customer or the volume (SPECIAL, MEMBER, WHOLESALE, tiered RETAIL) still
 *    win when their unit price × factor is cheaper — the "lowest price wins"
 *    rule of resolveUnitPrice, applied to the package.
 */
export function resolvePackagePrice(
  product: PricedProduct,
  packaging: SellablePackaging,
  rules: PriceRule[],
  context: PriceContext & { quantity: DecimalInput /* packages */ },
): ResolvedPackagePrice {
  const factor = toDecimal(packaging.factor);
  const unit = resolveUnitPrice(product, rules, {
    ...context,
    quantity: toDecimal(context.quantity).times(factor),
  });
  const fromUnit = roundMoney(unit.unitPrice.times(factor));
  const fromUnitResult: ResolvedPackagePrice = {
    packagePrice: fromUnit,
    priceType: unit.priceType,
    source: unit.source,
    priceListId: unit.priceListId,
  };
  if (packaging.sellingPrice === null) return fromUnitResult;

  const rule = unit.priceListId ? rules.find((r) => r.id === unit.priceListId) : undefined;
  const isBaseOverride =
    rule?.priceType === 'RETAIL' && toDecimal(rule.minQuantity).lessThanOrEqualTo(1);
  const isOffer = unit.source === 'WHOLESALE' || (unit.source === 'PRICE_LIST' && !isBaseOverride);
  const packagePrice = toDecimal(packaging.sellingPrice);
  if (isOffer && fromUnit.lessThan(packagePrice)) return fromUnitResult;
  return { packagePrice, priceType: 'RETAIL', source: 'PACKAGE', priceListId: null };
}

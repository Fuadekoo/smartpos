/**
 * Offline pricing: a faithful port of the server's pricing.service and
 * saleCalculator.service, used ONLY while the server is unreachable. It
 * produces the same Quote shape as POST /pos/quote, so the POS screen works
 * unchanged. The server prices every synced sale again; nothing here is trusted.
 */
import type { Discount, Quote, QuoteLine, SaleContext } from "@/lib/api/pos";
import {
  add,
  cmp,
  div,
  type Exact,
  ex,
  HUNDRED,
  isInteger,
  isZero,
  min,
  mul,
  ONE,
  percentOf,
  round,
  sub,
  sum,
  toFixed,
  toPlain,
  truncate,
  ZERO,
} from "./exact";
import type { OfflinePack, OfflinePriceRule, OfflineProduct } from "./types";

/** A cart the till can't price offline (unknown product, bad quantity…). */
export class OfflinePricingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OfflinePricingError";
  }
}

interface ResolvedPrice {
  unitPrice: Exact;
  priceType: string;
  source: "BASE" | "WHOLESALE" | "PRICE_LIST" | "PACKAGE";
  priceListId: string | null;
}

interface PriceContext {
  /** Base units. */
  quantity: Exact;
  branchId: string;
  isMember: boolean;
  at: Date;
}

function applicable(rule: OfflinePriceRule, ctx: PriceContext): boolean {
  if (rule.startsAt && new Date(rule.startsAt) > ctx.at) return false;
  if (rule.endsAt && new Date(rule.endsAt) <= ctx.at) return false;
  if (rule.branchId && rule.branchId !== ctx.branchId) return false;
  if (cmp(ctx.quantity, ex(rule.minQuantity)) < 0) return false;
  if (rule.priceType === "MEMBER" && !ctx.isMember) return false;
  return true;
}

const isBaseOverride = (r: OfflinePriceRule) =>
  r.priceType === "RETAIL" && cmp(ex(r.minQuantity), ONE) <= 0;

/** Same rules as the server: branch rules shadow global ones, the lowest price wins. */
export function resolveUnitPrice(
  product: OfflineProduct,
  rules: OfflinePriceRule[],
  ctx: PriceContext,
): ResolvedPrice {
  const matching = rules.filter((r) => applicable(r, ctx));
  const typesWithBranchRule = new Set(matching.filter((r) => r.branchId).map((r) => r.priceType));
  const effective = matching.filter((r) => r.branchId || !typesWithBranchRule.has(r.priceType));

  type Candidate = ResolvedPrice & { order: number };
  const fromRule = (r: OfflinePriceRule, order: number): Candidate => ({
    unitPrice: ex(r.price),
    priceType: r.priceType,
    source: "PRICE_LIST",
    priceListId: r.id,
    order,
  });

  const overrides = effective.filter(isBaseOverride);
  const base: Candidate = overrides.length
    ? overrides
        .map((r) => fromRule(r, 1))
        .reduce((a, b) => (cmp(b.unitPrice, a.unitPrice) < 0 ? b : a))
    : {
        unitPrice: ex(product.sellingPrice),
        priceType: "RETAIL",
        source: "BASE",
        priceListId: null,
        order: 2,
      };

  const offers: Candidate[] = effective
    .filter((r) => !isBaseOverride(r))
    .map((r) => fromRule(r, 0));
  if (
    product.wholesalePrice !== null &&
    product.wholesaleMinQty !== null &&
    cmp(ctx.quantity, ex(product.wholesaleMinQty)) >= 0
  ) {
    offers.push({
      unitPrice: ex(product.wholesalePrice),
      priceType: "WHOLESALE",
      source: "WHOLESALE",
      priceListId: null,
      order: 1,
    });
  }

  const best = [base, ...offers].reduce((a, b) => {
    const c = cmp(b.unitPrice, a.unitPrice);
    return c < 0 || (c === 0 && b.order < a.order) ? b : a;
  });
  return {
    unitPrice: best.unitPrice,
    priceType: best.priceType,
    source: best.source,
    priceListId: best.priceListId,
  };
}

/** Price of ONE package when `packages` of them are sold (server: resolvePackagePrice). */
export function resolvePackagePrice(
  product: OfflineProduct,
  packaging: { factor: string; sellingPrice: string | null },
  rules: OfflinePriceRule[],
  ctx: Omit<PriceContext, "quantity"> & { packages: Exact },
): ResolvedPrice {
  const factor = ex(packaging.factor);
  const unit = resolveUnitPrice(product, rules, { ...ctx, quantity: mul(ctx.packages, factor) });
  const fromUnit: ResolvedPrice = { ...unit, unitPrice: round(mul(unit.unitPrice, factor)) };
  if (packaging.sellingPrice === null) return fromUnit;

  const rule = unit.priceListId ? rules.find((r) => r.id === unit.priceListId) : undefined;
  const isOffer =
    unit.source === "WHOLESALE" ||
    (unit.source === "PRICE_LIST" && !(rule && isBaseOverride(rule)));
  const packagePrice = ex(packaging.sellingPrice);
  if (isOffer && cmp(fromUnit.unitPrice, packagePrice) < 0) return fromUnit;
  return { unitPrice: packagePrice, priceType: "RETAIL", source: "PACKAGE", priceListId: null };
}

function discountAmount(base: Exact, discount: Discount | null | undefined): Exact {
  if (!discount) return ZERO;
  const value = ex(discount.value);
  if (cmp(value, ZERO) < 0) throw new OfflinePricingError("Discount cannot be negative");
  if (discount.type === "PERCENTAGE") {
    if (cmp(value, HUNDRED) > 0)
      throw new OfflinePricingError("Percentage discount cannot exceed 100%");
    return round(percentOf(base, value));
  }
  return min(round(value), base);
}

/** Largest-remainder split, exact to the cent (server: allocateProportionally). */
function allocateProportionally(total: Exact, weights: Exact[]): Exact[] {
  const amount = round(total);
  if (weights.length === 0) return [];
  const weightSum = sum(weights);
  if (isZero(weightSum)) return weights.map((_, i) => (i === 0 ? amount : ZERO));
  const raw = weights.map((w) => div(mul(amount, w), weightSum));
  const floored = raw.map((r) => truncate(r, 2));
  let remainderCents = Number(toFixed(mul(sub(amount, sum(floored)), HUNDRED), 0));
  const order = raw
    .map((r, index) => ({ index, fraction: sub(r, floored[index]) }))
    .sort((a, b) => cmp(b.fraction, a.fraction));
  const result = [...floored];
  for (const { index } of order) {
    if (remainderCents <= 0) break;
    result[index] = add(result[index], ex("0.01"));
    remainderCents -= 1;
  }
  return result;
}

interface PricedLine {
  product: OfflineProduct;
  packaging: { id: string; name: string; factor: string } | null;
  quantity: Exact;
  baseQuantity: Exact;
  unitPrice: Exact;
  priceType: string;
  discount: Discount | null;
}

export interface OfflineQuoteOptions {
  isMember: boolean;
  /** Base units already sold offline and not yet synced, per product. */
  reserved?: Record<string, string>;
  at?: Date;
}

/** POST /pos/quote, computed on the device from the offline pack. */
export function offlineQuote(
  pack: OfflinePack,
  ctx: SaleContext,
  options: OfflineQuoteOptions,
): Quote {
  const at = options.at ?? new Date();
  const products = new Map(pack.products.map((p) => [p.id, p]));
  const priceCtx = { branchId: ctx.branchId, isMember: options.isMember, at };

  const lines: PricedLine[] = ctx.items.map((item) => {
    const product = products.get(item.productId);
    if (!product) {
      throw new OfflinePricingError(
        "A product in this cart isn't in the offline catalog. Remove it or wait for the connection.",
      );
    }
    const quantity = ex(item.quantity);
    if (cmp(quantity, ZERO) <= 0)
      throw new OfflinePricingError("Quantity must be greater than zero");
    const rules = pack.priceRules.filter((r) => r.productId === product.id);
    if (item.packagingId) {
      const packaging = product.packagings.find((p) => p.id === item.packagingId && p.canSell);
      if (!packaging) throw new OfflinePricingError(`${product.name}: this package can't be sold`);
      if (!isInteger(quantity)) {
        throw new OfflinePricingError(
          `${product.name} (${packaging.name}) is sold in whole packages only`,
        );
      }
      const price = resolvePackagePrice(product, packaging, rules, {
        ...priceCtx,
        packages: quantity,
      });
      return {
        product,
        packaging: { id: packaging.id, name: packaging.name, factor: packaging.factor },
        quantity,
        baseQuantity: mul(quantity, ex(packaging.factor)),
        unitPrice: price.unitPrice,
        priceType: price.priceType,
        discount: item.discount ?? null,
      };
    }
    if (!product.unit.allowDecimal && !isInteger(quantity)) {
      throw new OfflinePricingError(`${product.name} is sold in whole units only`);
    }
    const price = resolveUnitPrice(product, rules, { ...priceCtx, quantity });
    return {
      product,
      packaging: null,
      quantity,
      baseQuantity: quantity,
      unitPrice: price.unitPrice,
      priceType: price.priceType,
      discount: item.discount ?? null,
    };
  });

  // --- saleCalculator.calculateSale ---------------------------------------------
  const includeTax = pack.settings.pricesIncludeTax;
  const prepared = lines.map((l) => {
    const lineSubtotal = round(mul(l.quantity, l.unitPrice));
    const itemDiscount = discountAmount(lineSubtotal, l.discount);
    return { lineSubtotal, itemDiscount, afterItem: sub(lineSubtotal, itemDiscount) };
  });
  const orderDiscountAmount = discountAmount(
    sum(prepared.map((p) => p.afterItem)),
    ctx.orderDiscount,
  );
  const allocations = allocateProportionally(
    orderDiscountAmount,
    prepared.map((p) => p.afterItem),
  );

  const calculated = prepared.map((p, i) => {
    const rate = ex(lines[i].product.taxCategory?.rate ?? "0");
    const orderDiscount = allocations[i] ?? ZERO;
    const net = sub(p.afterItem, orderDiscount);
    let taxable: Exact;
    let tax: Exact;
    let lineTotal: Exact;
    if (includeTax) {
      taxable = round(div(net, div(add(HUNDRED, rate), HUNDRED)));
      tax = sub(net, taxable);
      lineTotal = net;
    } else {
      taxable = net;
      tax = round(percentOf(net, rate));
      lineTotal = add(net, tax);
    }
    return {
      ...p,
      rate,
      orderDiscount,
      discount: add(p.itemDiscount, orderDiscount),
      taxable,
      tax,
      lineTotal,
    };
  });

  // Stock per product across all its lines, minus unsynced offline sales.
  const requested = new Map<string, Exact>();
  for (const l of lines)
    requested.set(l.product.id, add(requested.get(l.product.id) ?? ZERO, l.baseQuantity));
  const available = (p: OfflineProduct) => sub(ex(p.stock), ex(options.reserved?.[p.id] ?? "0"));

  const items: QuoteLine[] = lines.map((l, i) => {
    const c = calculated[i];
    const onHand = available(l.product);
    return {
      productId: l.product.id,
      productName: l.product.name,
      sku: l.product.sku,
      packaging: l.packaging
        ? { id: l.packaging.id, name: l.packaging.name, factor: toPlain(ex(l.packaging.factor)) }
        : null,
      quantity: toPlain(l.quantity),
      baseQuantity: toPlain(l.baseQuantity),
      unitPrice: toFixed(l.unitPrice),
      priceType: l.priceType,
      discountAmount: toFixed(c.discount),
      taxRate: toPlain(c.rate),
      taxAmount: toFixed(c.tax),
      lineSubtotal: toFixed(c.lineSubtotal),
      lineTotal: toFixed(c.lineTotal),
      stock: {
        available: toPlain(cmp(onHand, ZERO) < 0 ? ZERO : onHand),
        sufficient: cmp(onHand, requested.get(l.product.id) ?? ZERO) >= 0,
      },
    };
  });

  const breakdown = new Map<string, { rate: Exact; taxable: Exact; tax: Exact }>();
  for (const c of calculated) {
    const key = toPlain(c.rate);
    const entry = breakdown.get(key) ?? { rate: c.rate, taxable: ZERO, tax: ZERO };
    entry.taxable = add(entry.taxable, c.taxable);
    entry.tax = add(entry.tax, c.tax);
    breakdown.set(key, entry);
  }
  const itemDiscountTotal = sum(calculated.map((c) => c.itemDiscount));

  return {
    branchId: ctx.branchId,
    items,
    totals: {
      subtotal: toFixed(sum(calculated.map((c) => c.lineSubtotal))),
      itemDiscountTotal: toFixed(itemDiscountTotal),
      orderDiscountAmount: toFixed(orderDiscountAmount),
      discountTotal: toFixed(add(itemDiscountTotal, orderDiscountAmount)),
      taxableAmount: toFixed(sum(calculated.map((c) => c.taxable))),
      taxTotal: toFixed(sum(calculated.map((c) => c.tax))),
      grandTotal: toFixed(sum(calculated.map((c) => c.lineTotal))),
    },
    taxBreakdown: [...breakdown.values()]
      .sort((a, b) => cmp(a.rate, b.rate))
      .map((b) => ({
        rate: toPlain(b.rate),
        taxableAmount: toFixed(b.taxable),
        taxAmount: toFixed(b.tax),
      })),
    pricesIncludeTax: includeTax,
  };
}

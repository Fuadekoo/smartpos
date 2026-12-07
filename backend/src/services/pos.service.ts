/**
 * Point of sale: quotes, server-side carts (hold/resume) and checkout.
 *
 * Prices, discounts, tax and totals are ALWAYS computed here from the catalog;
 * the client only sends product, quantity and requested discounts. Carts are
 * re-priced on every change and again at checkout, inside the completing
 * transaction, together with stock deduction, payments, customer credit,
 * loyalty, the cash drawer and the audit trail.
 */
import { randomUUID } from 'node:crypto';
import type { Db, TxClient } from '../config/database.js';
import { prisma } from '../config/database.js';
import { PERMISSIONS } from '../constants/permissions.js';
import { Prisma, type DiscountType, type PriceType } from '../generated/prisma/client.js';
import { branchRepository } from '../repositories/branch.repository.js';
import { cashShiftRepository } from '../repositories/cashShift.repository.js';
import { customerRepository } from '../repositories/customer.repository.js';
import { inventoryRepository } from '../repositories/inventory.repository.js';
import { productRepository, type ProductRecord } from '../repositories/product.repository.js';
import {
  saleRepository,
  type SaleRecord,
  type SaleSummaryRecord,
} from '../repositories/sale.repository.js';
import type { AuthUser, RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { assertBranchAccess, resolveBranchId } from '../utils/branchAccess.js';
import {
  formatCost,
  formatMoney,
  formatQuantity,
  roundMoney,
  sum,
  toDecimal,
  ZERO,
} from '../utils/decimal.js';
import { buildPaginationMeta, toSkipTake } from '../utils/pagination.js';
import { formatDateOnly } from '../utils/time.js';
import { withTransaction } from '../utils/transaction.js';
import type {
  CheckoutInput,
  CreateCartInput,
  DiscountBody,
  LineInput,
  ListCartsQuery,
  QuoteInput,
  TenderInputBody,
  UpdateCartInput,
  UpdateCartItemInput,
} from '../validators/pos.validator.js';
import { AUDIT_ACTIONS, auditService } from './audit.service.js';
import { cashDrawerService } from './cashDrawer.service.js';
import { customerAccountService } from './customerAccount.service.js';
import { nextDocumentNumber } from './documentNumber.service.js';
import { canSeeCost } from './product.service.js';
import { resolvePackagePrice, resolveUnitPrice } from './pricing.service.js';
import {
  allocatePayments,
  calculateSale,
  type CalculatedTotals,
  type DiscountInput,
} from './saleCalculator.service.js';
import { settingsService } from './settings.service.js';
import { stockLedger } from './stockLedger.service.js';

/** Stock is protected by row locks, so READ COMMITTED avoids needless serialization retries. */
export const SALE_TX = {
  isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
  timeoutMs: 30_000,
};

// -----------------------------------------------------------------------------
// DTOs
// -----------------------------------------------------------------------------

const personName = (p: { id: string; firstName: string; lastName: string } | null) =>
  p ? { id: p.id, name: `${p.firstName} ${p.lastName}` } : null;

/**
 * How a sale line was sold. `quantity` is always in base units (24 bottles);
 * a package line also reports packages (1 crate) and the price of one package.
 */
export function packagingView(i: {
  quantity: Prisma.Decimal;
  lineSubtotal: Prisma.Decimal;
  packagingId: string | null;
  packagingName: string | null;
  packagingFactor: Prisma.Decimal;
}) {
  if (!i.packagingName || i.packagingFactor.lessThanOrEqualTo(1)) {
    return { packaging: null, packageQuantity: null, packagePrice: null };
  }
  const packages = i.quantity.dividedBy(i.packagingFactor);
  return {
    packaging: {
      id: i.packagingId,
      name: i.packagingName,
      factor: formatQuantity(i.packagingFactor),
    },
    packageQuantity: formatQuantity(packages),
    packagePrice: packages.isZero()
      ? null
      : formatMoney(roundMoney(i.lineSubtotal.dividedBy(packages))),
  };
}

export function toSaleDto(s: SaleRecord, showCost: boolean) {
  return {
    id: s.id,
    invoiceNumber: s.invoiceNumber,
    receiptNumber: s.receiptNumber,
    status: s.status,
    paymentStatus: s.paymentStatus,
    branch: { id: s.branch.id, code: s.branch.code, name: s.branch.name },
    cashier: personName(s.cashier)!,
    customer: s.customer
      ? { id: s.customer.id, code: s.customer.code, name: s.customer.name }
      : null,
    items: s.items.map((i) => ({
      id: i.id,
      productId: i.productId,
      productName: i.productName,
      sku: i.sku,
      barcode: i.barcode,
      ...packagingView(i),
      quantity: formatQuantity(i.quantity),
      unitPrice: formatMoney(i.unitPrice),
      priceType: i.priceType,
      discount:
        i.discountType && i.discountValue
          ? { type: i.discountType, value: formatMoney(i.discountValue) }
          : null,
      discountAmount: formatMoney(i.discountAmount),
      taxRate: formatQuantity(i.taxRate),
      taxAmount: formatMoney(i.taxAmount),
      lineSubtotal: formatMoney(i.lineSubtotal),
      lineTotal: formatMoney(i.lineTotal),
      returnedQuantity: formatQuantity(i.returnedQuantity),
      unitCost: showCost ? formatCost(i.unitCost) : null,
      batches: i.batches.map((b) => ({
        batchNumber: b.batch.batchNumber,
        expiryDate: formatDateOnly(b.batch.expiryDate),
        quantity: formatQuantity(b.quantity),
      })),
    })),
    orderDiscount:
      s.orderDiscountType && s.orderDiscountValue
        ? { type: s.orderDiscountType, value: formatMoney(s.orderDiscountValue) }
        : null,
    totals: {
      subtotal: formatMoney(s.subtotal),
      itemDiscountTotal: formatMoney(s.itemDiscountTotal),
      orderDiscountAmount: formatMoney(s.orderDiscountAmount),
      discountTotal: formatMoney(s.discountTotal),
      taxableAmount: formatMoney(s.taxableAmount),
      taxTotal: formatMoney(s.taxTotal),
      grandTotal: formatMoney(s.grandTotal),
      amountPaid: formatMoney(s.amountPaid),
      changeDue: formatMoney(s.changeDue),
      amountDue: formatMoney(s.amountDue),
      refundedAmount: formatMoney(s.refundedAmount),
      costTotal: showCost ? formatMoney(s.costTotal) : null,
    },
    payments: s.payments.map((p) => ({
      id: p.id,
      direction: p.direction,
      method: p.method,
      amount: formatMoney(p.amount),
      tenderedAmount: p.tenderedAmount ? formatMoney(p.tenderedAmount) : null,
      changeAmount: formatMoney(p.changeAmount),
      reference: p.reference,
      provider: p.provider,
      status: p.status,
      paidAt: p.paidAt,
    })),
    returns: s.returns.map((r) => ({
      id: r.id,
      returnNumber: r.returnNumber,
      totalRefund: formatMoney(r.totalRefund),
      createdAt: r.createdAt,
    })),
    isCreditSale: s.isCreditSale,
    holdLabel: s.holdLabel,
    note: s.note,
    heldAt: s.heldAt,
    completedAt: s.completedAt,
    cancelledAt: s.cancelledAt,
    cancelReason: s.cancelReason,
    cancelledBy: personName(s.cancelledBy),
    cancelAuthorizedBy: personName(s.cancelAuthorizedBy),
    createdAt: s.createdAt,
  };
}

export type SaleDto = ReturnType<typeof toSaleDto>;

export function toSaleSummaryDto(s: SaleSummaryRecord) {
  return {
    id: s.id,
    invoiceNumber: s.invoiceNumber,
    receiptNumber: s.receiptNumber,
    status: s.status,
    paymentStatus: s.paymentStatus,
    grandTotal: formatMoney(s.grandTotal),
    amountPaid: formatMoney(s.amountPaid),
    amountDue: formatMoney(s.amountDue),
    refundedAmount: formatMoney(s.refundedAmount),
    isCreditSale: s.isCreditSale,
    itemCount: s._count.items,
    holdLabel: s.holdLabel,
    heldAt: s.heldAt,
    completedAt: s.completedAt,
    createdAt: s.createdAt,
    branch: s.branch,
    cashier: personName(s.cashier)!,
    customer: s.customer,
  };
}

// -----------------------------------------------------------------------------
// Pricing
// -----------------------------------------------------------------------------

type PackagingRecord = ProductRecord['packagings'][number];

/** A cart line resolved to its product and, when sold as a package, the packaging. */
interface ResolvedItem {
  product: ProductRecord;
  packaging: PackagingRecord | null;
}

interface LineToPrice extends ResolvedItem {
  /** Packages for a package line, base units otherwise. */
  quantity: string;
  discount: DiscountInput | null;
}

interface PricedLine extends LineToPrice {
  /** Base units moved out of stock (packages × factor). */
  baseQuantity: Prisma.Decimal;
  /** Price of one sold unit: one package for a package line, one base unit otherwise. */
  unitPrice: Prisma.Decimal;
  priceType: PriceType;
}

/** Packaging snapshot columns of a sale item. */
function packagingSnapshot(packaging: PackagingRecord | null) {
  return {
    packagingId: packaging?.id ?? null,
    packagingName: packaging?.name ?? null,
    packagingFactor: packaging?.factor ?? new Prisma.Decimal(1),
  };
}

/** Per-base-unit price kept on the sale item for reference (2 dp). */
function baseUnitPrice(line: PricedLine, soldUnitPrice: Prisma.Decimal) {
  return line.packaging
    ? roundMoney(soldUnitPrice.dividedBy(line.packaging.factor))
    : soldUnitPrice;
}

/** Turns a stored cart item (base units) back into a line input (packages for package lines). */
function storedLine(item: {
  productId: string;
  quantity: Prisma.Decimal;
  packagingId: string | null;
  packagingFactor: Prisma.Decimal;
  discountType: DiscountType | null;
  discountValue: Prisma.Decimal | null;
}) {
  return {
    productId: item.productId,
    packagingId: item.packagingId,
    quantity: (item.packagingId
      ? item.quantity.dividedBy(item.packagingFactor)
      : item.quantity
    ).toString(),
    discount:
      item.discountType && item.discountValue
        ? { type: item.discountType, value: item.discountValue }
        : null,
  };
}

interface PricedSale {
  lines: PricedLine[];
  totals: CalculatedTotals;
  pricesIncludeTax: boolean;
}

function toDiscount(d: DiscountBody | null | undefined): DiscountInput | null {
  return d ? { type: d.type, value: d.value } : null;
}

/**
 * Resolves products by id or scanned code; all must be active and sellable.
 * A scanned package barcode (crate, carton…) selects that packaging; otherwise
 * `packagingId` does. A packaging must belong to the product and be sellable.
 */
async function resolveProducts(
  lines: Array<{
    productId?: string | undefined;
    code?: string | undefined;
    packagingId?: string | null | undefined;
  }>,
  db: Db,
): Promise<ResolvedItem[]> {
  const resolved: ResolvedItem[] = [];
  for (const line of lines) {
    let product: ProductRecord | null;
    let scannedPackagingId: string | null = null;
    if (line.productId) {
      product = await productRepository.findById(line.productId, db);
    } else {
      product = await productRepository.findByCode(line.code!, db);
      if (!product) {
        const hit = await productRepository.findByPackagingBarcode(line.code!, db);
        if (hit) {
          product = hit.product;
          scannedPackagingId = hit.packagingId;
        }
      }
    }
    if (!product) {
      throw AppError.unprocessable(
        'PRODUCT_NOT_FOUND',
        `Product not found: ${line.productId ?? line.code}`,
      );
    }
    if (!product.isActive) {
      throw AppError.unprocessable('PRODUCT_INACTIVE', `${product.name} is not available for sale`);
    }
    if (line.packagingId && scannedPackagingId && line.packagingId !== scannedPackagingId) {
      throw AppError.unprocessable(
        'INVALID_PACKAGING',
        `The scanned code is a different package of ${product.name}`,
      );
    }
    const packagingId = line.packagingId ?? scannedPackagingId;
    let packaging: PackagingRecord | null = null;
    if (packagingId) {
      packaging = product.packagings.find((p) => p.id === packagingId) ?? null;
      if (!packaging) {
        throw AppError.unprocessable(
          'INVALID_PACKAGING',
          `This packaging does not belong to ${product.name}`,
          { productId: product.id, packagingId },
        );
      }
      if (!packaging.canSell) {
        throw AppError.unprocessable(
          'PACKAGING_NOT_SELLABLE',
          `${product.name} is not sold per ${packaging.name}`,
          { productId: product.id, packagingId },
        );
      }
    }
    resolved.push({ product, packaging });
  }
  return resolved;
}

async function priceSale(
  db: Db,
  input: {
    branchId: string;
    isMember: boolean;
    lines: LineToPrice[];
    orderDiscount: DiscountInput | null;
  },
): Promise<PricedSale> {
  const pricesIncludeTax = await settingsService.get('tax.pricesIncludeTax', input.branchId, db);
  const productIds = [...new Set(input.lines.map((l) => l.product.id))];
  const rules = await db.productPrice.findMany({ where: { productId: { in: productIds } } });

  // A package line is priced per package (quantity = packages, unit price = one
  // package) so its subtotal is exactly packages × package price; tax and
  // discounts then apply to it like any other line. See resolvePackagePrice for
  // how package prices and offers interact.
  const lines: PricedLine[] = input.lines.map((line) => {
    const quantity = toDecimal(line.quantity);
    const productRules = rules.filter((r) => r.productId === line.product.id);
    if (line.packaging) {
      if (!quantity.isInteger()) {
        throw AppError.unprocessable(
          'WHOLE_QUANTITY_REQUIRED',
          `${line.product.name} (${line.packaging.name}) is sold in whole packages only`,
          { productId: line.product.id, packagingId: line.packaging.id },
        );
      }
      const price = resolvePackagePrice(line.product, line.packaging, productRules, {
        quantity,
        branchId: input.branchId,
        isMember: input.isMember,
      });
      return {
        ...line,
        baseQuantity: quantity.times(line.packaging.factor),
        unitPrice: price.packagePrice,
        priceType: price.priceType,
      };
    }
    if (!line.product.unit.allowDecimal && !quantity.isInteger()) {
      throw AppError.unprocessable(
        'WHOLE_QUANTITY_REQUIRED',
        `${line.product.name} is sold in whole units only`,
        {
          productId: line.product.id,
        },
      );
    }
    const price = resolveUnitPrice(line.product, productRules, {
      quantity,
      branchId: input.branchId,
      isMember: input.isMember,
    });
    return {
      ...line,
      baseQuantity: quantity,
      unitPrice: price.unitPrice,
      priceType: price.priceType,
    };
  });

  const totals = calculateSale(
    lines.map((l) => ({
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      taxRate: l.product.taxCategory?.rate ?? 0,
      discount: l.discount,
    })),
    { orderDiscount: input.orderDiscount, pricesIncludeTax },
  );
  return { lines, totals, pricesIncludeTax };
}

function assertDiscountAllowed(actor: AuthUser, hasDiscount: boolean) {
  if (hasDiscount && !actor.isAdmin && !actor.permissions.has(PERMISSIONS.POS_DISCOUNT)) {
    throw new AppError(403, 'DISCOUNT_NOT_ALLOWED', 'You are not allowed to give discounts', {
      required: [PERMISSIONS.POS_DISCOUNT],
    });
  }
}

async function loadCustomer(customerId: string | null | undefined, db: Db) {
  if (!customerId) return null;
  const customer = await customerRepository.findBasic(customerId, db);
  if (!customer || customer.deletedAt)
    throw AppError.unprocessable('INVALID_CUSTOMER', 'Customer does not exist');
  if (!customer.isActive)
    throw AppError.unprocessable('CUSTOMER_INACTIVE', 'Customer account is inactive');
  return customer;
}

async function usableBranch(actor: AuthUser, requested: string | undefined | null) {
  const branchId = resolveBranchId(actor, requested);
  const branch = await branchRepository.findBasic(branchId);
  if (!branch) throw AppError.notFound('Branch');
  if (!branch.isActive) throw AppError.unprocessable('BRANCH_INACTIVE', 'Branch is inactive');
  return branch;
}

/** Item rows (snapshots) for a priced sale. */
function itemRows(
  saleId: string,
  priced: PricedSale,
  extra?: (index: number) => Partial<Prisma.SaleItemCreateManyInput>,
) {
  return priced.lines.map((line, index) => {
    const calc = priced.totals.lines[index]!;
    return {
      id: randomUUID(),
      saleId,
      productId: line.product.id,
      productName: line.product.name,
      sku: line.product.sku,
      barcode: line.product.barcode,
      quantity: line.baseQuantity,
      unitPrice: baseUnitPrice(line, calc.unitPrice),
      ...packagingSnapshot(line.packaging),
      priceType: line.priceType,
      discountType: line.discount?.type ?? null,
      discountValue: line.discount ? toDecimal(line.discount.value) : null,
      discountAmount: calc.discountAmount,
      taxRate: calc.taxRate,
      taxAmount: calc.taxAmount,
      lineSubtotal: calc.lineSubtotal,
      lineTotal: calc.lineTotal,
      ...(extra ? extra(index) : {}),
    } satisfies Prisma.SaleItemCreateManyInput;
  });
}

function totalsData(
  priced: PricedSale,
  orderDiscount: DiscountInput | null,
): Prisma.SaleUncheckedUpdateInput {
  const t = priced.totals;
  return {
    subtotal: t.subtotal,
    itemDiscountTotal: t.itemDiscountTotal,
    orderDiscountType: (orderDiscount?.type as DiscountType | undefined) ?? null,
    orderDiscountValue: orderDiscount ? toDecimal(orderDiscount.value) : null,
    orderDiscountAmount: t.orderDiscountAmount,
    discountTotal: t.discountTotal,
    taxableAmount: t.taxableAmount,
    taxTotal: t.taxTotal,
    grandTotal: t.grandTotal,
  };
}

// -----------------------------------------------------------------------------
// Completion (shared by cart checkout and one-shot checkout)
// -----------------------------------------------------------------------------

interface CompleteSaleInput {
  saleId: string;
  branch: { id: string; code: string };
  customerId: string | null;
  lines: Array<{
    productId?: string;
    code?: string;
    packagingId?: string | null;
    /** Packages for a package line, base units otherwise. */
    quantity: string;
    discount: DiscountInput | null;
  }>;
  orderDiscount: DiscountInput | null;
  payments: Array<TenderInputBody & { cardPaymentId?: string | null }>;
  note: string | null | undefined;
  idempotencyKey: string | null;
}

async function completeSale(
  tx: TxClient,
  input: CompleteSaleInput,
  actor: AuthUser,
  ctx: RequestContext,
) {
  if (input.lines.length === 0)
    throw AppError.unprocessable('EMPTY_CART', 'Add at least one item before checkout');
  assertDiscountAllowed(actor, Boolean(input.orderDiscount) || input.lines.some((l) => l.discount));

  // Sequential: one transaction is one connection, which cannot run queries in parallel.
  const customer = await loadCustomer(input.customerId, tx);
  const allowCredit = await settingsService.get('sales.allowCreditSales', input.branch.id, tx);
  const requireShift = await settingsService.get('pos.requireOpenShift', input.branch.id, tx);
  const loyalty = await settingsService.get('loyalty', input.branch.id, tx);

  // 1. Price everything server-side.
  const resolved = await resolveProducts(input.lines, tx);
  const priced = await priceSale(tx, {
    branchId: input.branch.id,
    isMember: Boolean(customer?.loyaltyCardNo),
    lines: input.lines.map((l, i) => ({
      ...resolved[i]!,
      quantity: l.quantity,
      discount: l.discount,
    })),
    orderDiscount: input.orderDiscount,
  });
  const grandTotal = priced.totals.grandTotal;

  // 2. Validate payments against the server total.
  const allocation = allocatePayments(grandTotal, input.payments);
  if (allocation.creditAmount.greaterThan(0)) {
    if (!customer)
      throw AppError.unprocessable('CUSTOMER_REQUIRED', 'Select a customer to sell on credit');
    if (!allowCredit)
      throw AppError.unprocessable('CREDIT_SALES_DISABLED', 'Credit sales are disabled');
    if (!actor.isAdmin && !actor.permissions.has(PERMISSIONS.CUSTOMERS_CREDIT)) {
      throw new AppError(403, 'CREDIT_NOT_ALLOWED', 'You are not allowed to sell on credit', {
        required: [PERMISSIONS.CUSTOMERS_CREDIT],
      });
    }
  }

  // 3. Cash shift.
  const shift = await cashShiftRepository.findOpenForCashier(actor.id, input.branch.id, tx);
  if (!shift && requireShift) {
    throw AppError.unprocessable('SHIFT_REQUIRED', 'Open a cash shift before selling');
  }

  // 4. Document numbers (released automatically if the transaction rolls back).
  const invoiceNumber = await nextDocumentNumber(tx, 'SALE_INVOICE', input.branch.code);
  const receiptNumber = await nextDocumentNumber(tx, 'RECEIPT', input.branch.code);

  // 5. Deduct stock (locks, FEFO, no overselling) and capture cost of goods sold.
  const stock = await stockLedger.apply(
    tx,
    priced.lines.map((line) => ({
      direction: 'OUT' as const,
      branchId: input.branch.id,
      productId: line.product.id,
      quantity: line.baseQuantity,
      type: 'SALE' as const,
      referenceType: 'SALE' as const,
      referenceId: input.saleId,
      referenceNo: invoiceNumber,
      performedById: actor.id,
    })),
  );

  // 6. Items (final snapshots), batch allocations and payments.
  const rows = itemRows(input.saleId, priced, (i) => ({
    unitCost: stock[i]!.unitCost,
    costTotal: stock[i]!.costTotal,
  }));
  await saleRepository.replaceItems(input.saleId, rows, tx);
  await saleRepository.createItemBatches(
    stock.flatMap((result, i) =>
      result.allocations
        .filter((a) => a.batchId)
        .map((a) => ({
          saleItemId: rows[i]!.id,
          batchId: a.batchId!,
          quantity: a.quantity,
          unitCost: a.unitCost,
        })),
    ),
    tx,
  );
  for (const tender of allocation.tenders) {
    await saleRepository.createPayment(
      {
        saleId: input.saleId,
        method: tender.method,
        amount: tender.applied,
        tenderedAmount: tender.method === 'CASH' ? tender.tendered : null,
        changeAmount: tender.change,
        reference: tender.reference,
        provider: tender.provider,
        cardPaymentId: tender.cardPaymentId,
        receivedById: actor.id,
        cashShiftId: shift?.id ?? null,
      },
      tx,
    );
  }

  // 7. Customer credit, cash drawer, loyalty.
  if (allocation.creditAmount.greaterThan(0)) {
    await customerAccountService.charge(tx, customer!.id, allocation.creditAmount, {
      entryType: 'SALE',
      referenceType: 'SALE',
      referenceId: input.saleId,
      referenceNo: invoiceNumber,
      description: `Credit sale ${invoiceNumber}`,
    });
  }
  const cashIn = sum(allocation.tenders.filter((t) => t.method === 'CASH').map((t) => t.applied));
  if (shift && cashIn.greaterThan(0)) {
    await cashDrawerService.record(tx, {
      cashShiftId: shift.id,
      type: 'CASH_SALE',
      amount: cashIn,
      saleId: input.saleId,
      referenceType: 'SALE',
      referenceId: input.saleId,
      createdById: actor.id,
    });
  }
  if (customer && loyalty.enabled) {
    const points = roundMoney(grandTotal.times(toDecimal(loyalty.pointsPerCurrencyUnit)));
    if (points.greaterThan(0)) {
      await customerAccountService.adjustLoyalty(
        tx,
        customer.id,
        points,
        'EARN',
        input.saleId,
        invoiceNumber,
      );
    }
  }

  // 8. Finalise the sale header.
  const amountDue = allocation.creditAmount;
  const paymentStatus = amountDue.isZero()
    ? 'PAID'
    : allocation.amountPaid.greaterThan(0)
      ? 'PARTIALLY_PAID'
      : 'PENDING';
  await saleRepository.update(
    input.saleId,
    {
      ...totalsData(priced, input.orderDiscount),
      invoiceNumber,
      receiptNumber,
      status: 'COMPLETED',
      paymentStatus,
      amountPaid: allocation.amountPaid,
      changeDue: allocation.changeDue,
      amountDue,
      isCreditSale: amountDue.greaterThan(0),
      costTotal: sum(stock.map((s) => s.costTotal)),
      customerId: customer?.id ?? null,
      cashierId: actor.id,
      cashShiftId: shift?.id ?? null,
      completedAt: new Date(),
      heldAt: null,
      ...(input.note !== undefined ? { note: input.note } : {}),
      ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
    },
    tx,
  );

  await auditService.record(tx, ctx, {
    action: AUDIT_ACTIONS.SALE_COMPLETED,
    entityType: 'Sale',
    entityId: input.saleId,
    branchId: input.branch.id,
    metadata: {
      invoiceNumber,
      grandTotal: grandTotal.toFixed(2),
      payments: allocation.tenders.map((t) => ({ method: t.method, amount: t.applied.toFixed(2) })),
      discountTotal: priced.totals.discountTotal.toFixed(2),
    },
  });
}

/** Returns the existing sale for a replayed idempotency key, or null. */
async function findReplay(key: string | null, actor: AuthUser) {
  if (!key) return null;
  const existing = await saleRepository.findByIdempotencyKey(key);
  if (!existing) return null;
  if (existing.cashierId !== actor.id || existing.status === 'HELD') {
    throw AppError.conflict('This Idempotency-Key has already been used for a different request');
  }
  return existing.id;
}

function isIdempotencyConflict(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002' &&
    JSON.stringify(error.meta ?? {}).includes('idempotencyKey')
  );
}

// -----------------------------------------------------------------------------
// Carts
// -----------------------------------------------------------------------------

async function lockCart(tx: TxClient, id: string, actor: AuthUser) {
  const sale = await saleRepository.lock(tx, id);
  if (!sale) throw AppError.notFound('Cart');
  assertBranchAccess(actor, sale.branchId);
  if (sale.status !== 'HELD')
    throw AppError.unprocessable('SALE_NOT_OPEN', 'This sale is no longer open');
  return sale;
}

/** Re-prices every line of a cart and updates its totals. */
async function recalculateCart(tx: TxClient, saleId: string) {
  const sale = await tx.sale.findUniqueOrThrow({
    where: { id: saleId },
    select: { branchId: true, customerId: true, orderDiscountType: true, orderDiscountValue: true },
  });
  const items = await saleRepository.findItems(saleId, tx);
  const orderDiscount =
    sale.orderDiscountType && sale.orderDiscountValue
      ? { type: sale.orderDiscountType, value: sale.orderDiscountValue }
      : null;
  if (items.length === 0) {
    await saleRepository.update(
      saleId,
      {
        subtotal: 0,
        itemDiscountTotal: 0,
        orderDiscountAmount: 0,
        discountTotal: 0,
        taxableAmount: 0,
        taxTotal: 0,
        grandTotal: 0,
      },
      tx,
    );
    return;
  }
  const customer = sale.customerId ? await customerRepository.findBasic(sale.customerId, tx) : null;
  const resolved = await resolveProducts(
    items.map((i) => ({ productId: i.productId })),
    tx,
  );
  const priced = await priceSale(tx, {
    branchId: sale.branchId,
    isMember: Boolean(customer?.loyaltyCardNo),
    lines: items.map((item, i) => {
      const { product } = resolved[i]!;
      const stored = storedLine(item);
      // A package removed or no longer sold while the cart was parked: keep the
      // same number of base units as a loose line rather than blocking the cart.
      const packaging =
        product.packagings.find((p) => p.id === item.packagingId && p.canSell) ?? null;
      return {
        product,
        packaging,
        quantity: packaging ? stored.quantity : item.quantity.toString(),
        discount: stored.discount,
      };
    }),
    orderDiscount,
  });
  for (const [index, item] of items.entries()) {
    const line = priced.lines[index]!;
    const calc = priced.totals.lines[index]!;
    await saleRepository.updateItem(
      item.id,
      {
        productName: line.product.name,
        sku: line.product.sku,
        barcode: line.product.barcode,
        quantity: line.baseQuantity,
        unitPrice: baseUnitPrice(line, calc.unitPrice),
        ...packagingSnapshot(line.packaging),
        priceType: line.priceType,
        discountAmount: calc.discountAmount,
        taxRate: calc.taxRate,
        taxAmount: calc.taxAmount,
        lineSubtotal: calc.lineSubtotal,
        lineTotal: calc.lineTotal,
      },
      tx,
    );
  }
  await saleRepository.update(saleId, totalsData(priced, orderDiscount), tx);
}

/**
 * Adds a line to a server cart. Lines merge only when product AND packaging
 * match, so loose bottles and a crate of the same drink stay separate lines.
 * Stored quantities are base units (1 crate of 24 → 24).
 */
async function addLine(tx: TxClient, saleId: string, line: LineInput) {
  const [{ product, packaging }] = (await resolveProducts([line], tx)) as [ResolvedItem];
  const discount = toDiscount(line.discount);
  const baseQuantity = toDecimal(line.quantity).times(packaging?.factor ?? 1);
  const existing = discount
    ? null
    : (await saleRepository.findItems(saleId, tx)).find(
        (i) =>
          i.productId === product.id &&
          i.packagingId === (packaging?.id ?? null) &&
          !i.discountType,
      );
  if (existing) {
    await saleRepository.updateItem(
      existing.id,
      { quantity: existing.quantity.plus(baseQuantity) },
      tx,
    );
    return;
  }
  await saleRepository.createItem(
    {
      saleId,
      productId: product.id,
      productName: product.name,
      sku: product.sku,
      barcode: product.barcode,
      quantity: baseQuantity,
      ...packagingSnapshot(packaging),
      unitPrice: product.sellingPrice,
      discountType: discount?.type ?? null,
      discountValue: discount ? toDecimal(discount.value) : null,
      lineSubtotal: 0,
      lineTotal: 0,
    },
    tx,
  );
}

async function loadSale(id: string, actor: AuthUser): Promise<SaleRecord> {
  const sale = await saleRepository.findById(id);
  if (!sale) throw AppError.notFound('Sale');
  assertBranchAccess(actor, sale.branchId);
  return sale;
}

async function saleDto(id: string, actor: AuthUser) {
  return toSaleDto(await loadSale(id, actor), canSeeCost(actor));
}

export const posService = {
  /** Stateless, read-only price calculation for client-side carts. */
  async quote(input: QuoteInput, actor: AuthUser) {
    const branch = await usableBranch(actor, input.branchId);
    assertDiscountAllowed(
      actor,
      Boolean(input.orderDiscount) || input.items.some((l) => l.discount),
    );
    const customer = await loadCustomer(input.customerId, prisma);
    const resolved = await resolveProducts(input.items, prisma);
    const priced = await priceSale(prisma, {
      branchId: branch.id,
      isMember: Boolean(customer?.loyaltyCardNo),
      lines: input.items.map((l, i) => ({
        ...resolved[i]!,
        quantity: l.quantity,
        discount: toDiscount(l.discount),
      })),
      orderDiscount: toDiscount(input.orderDiscount),
    });
    const available = await inventoryRepository.availableQuantities(
      branch.id,
      resolved.map((r) => r.product.id),
    );
    // Stock is checked per product across all its lines, in base units
    // (a crate and loose bottles of the same drink draw on the same stock).
    const requested = new Map<string, Prisma.Decimal>();
    for (const line of priced.lines) {
      requested.set(
        line.product.id,
        (requested.get(line.product.id) ?? ZERO).plus(line.baseQuantity),
      );
    }
    const t = priced.totals;
    return {
      branchId: branch.id,
      items: priced.lines.map((line, i) => {
        const calc = t.lines[i]!;
        const onHand = available.get(line.product.id) ?? ZERO;
        return {
          productId: line.product.id,
          productName: line.product.name,
          sku: line.product.sku,
          packaging: line.packaging
            ? {
                id: line.packaging.id,
                name: line.packaging.name,
                factor: formatQuantity(line.packaging.factor),
              }
            : null,
          quantity: formatQuantity(calc.quantity),
          baseQuantity: formatQuantity(line.baseQuantity),
          unitPrice: formatMoney(calc.unitPrice),
          priceType: line.priceType,
          discountAmount: formatMoney(calc.discountAmount),
          taxRate: formatQuantity(calc.taxRate),
          taxAmount: formatMoney(calc.taxAmount),
          lineSubtotal: formatMoney(calc.lineSubtotal),
          lineTotal: formatMoney(calc.lineTotal),
          stock: {
            available: formatQuantity(onHand),
            sufficient: onHand.greaterThanOrEqualTo(requested.get(line.product.id)!),
          },
        };
      }),
      totals: {
        subtotal: formatMoney(t.subtotal),
        itemDiscountTotal: formatMoney(t.itemDiscountTotal),
        orderDiscountAmount: formatMoney(t.orderDiscountAmount),
        discountTotal: formatMoney(t.discountTotal),
        taxableAmount: formatMoney(t.taxableAmount),
        taxTotal: formatMoney(t.taxTotal),
        grandTotal: formatMoney(t.grandTotal),
      },
      taxBreakdown: t.taxBreakdown.map((b) => ({
        rate: formatQuantity(b.rate),
        taxableAmount: formatMoney(b.taxableAmount),
        taxAmount: formatMoney(b.taxAmount),
      })),
      pricesIncludeTax: priced.pricesIncludeTax,
    };
  },

  /** One-shot checkout for client-side carts. Safe to retry with an Idempotency-Key. */
  async checkout(
    input: CheckoutInput,
    idempotencyKey: string | null,
    actor: AuthUser,
    ctx: RequestContext,
  ) {
    const replay = await findReplay(idempotencyKey, actor);
    if (replay) return { sale: await saleDto(replay, actor), replayed: true };

    const branch = await usableBranch(actor, input.branchId);
    const saleId = randomUUID();
    try {
      await withTransaction(async (tx) => {
        await saleRepository.create(
          {
            id: saleId,
            branchId: branch.id,
            cashierId: actor.id,
            ...(idempotencyKey ? { idempotencyKey } : {}),
          },
          tx,
        );
        await completeSale(
          tx,
          {
            saleId,
            branch,
            customerId: input.customerId ?? null,
            lines: input.items.map((l) => ({
              ...(l.productId ? { productId: l.productId } : { code: l.code! }),
              packagingId: l.packagingId ?? null,
              quantity: l.quantity,
              discount: toDiscount(l.discount),
            })),
            orderDiscount: toDiscount(input.orderDiscount),
            payments: input.payments,
            note: input.note,
            idempotencyKey,
          },
          actor,
          ctx,
        );
      }, SALE_TX);
    } catch (error) {
      if (idempotencyKey && isIdempotencyConflict(error)) {
        const winner = await findReplay(idempotencyKey, actor);
        if (winner) return { sale: await saleDto(winner, actor), replayed: true };
      }
      throw error;
    }
    return { sale: await saleDto(saleId, actor), replayed: false };
  },

  async createCart(input: CreateCartInput, actor: AuthUser) {
    const branch = await usableBranch(actor, input.branchId);
    assertDiscountAllowed(
      actor,
      Boolean(input.orderDiscount) || input.items.some((l) => l.discount),
    );
    await loadCustomer(input.customerId, prisma);
    const id = await withTransaction(async (tx) => {
      const orderDiscount = toDiscount(input.orderDiscount);
      const sale = await saleRepository.create(
        {
          branchId: branch.id,
          cashierId: actor.id,
          customerId: input.customerId ?? null,
          note: input.note ?? null,
          orderDiscountType: orderDiscount?.type ?? null,
          orderDiscountValue: orderDiscount ? toDecimal(orderDiscount.value) : null,
        },
        tx,
      );
      for (const line of input.items) await addLine(tx, sale.id, line);
      await recalculateCart(tx, sale.id);
      return sale.id;
    });
    return saleDto(id, actor);
  },

  async listCarts(query: ListCartsQuery, actor: AuthUser) {
    const where: Prisma.SaleWhereInput = { status: 'HELD' };
    if (query.branchId) {
      assertBranchAccess(actor, query.branchId);
      where.branchId = query.branchId;
    } else if (!actor.hasAllBranchAccess) {
      where.branchId = { in: [...actor.branchIds] };
    }
    if (query.held !== undefined) where.heldAt = query.held ? { not: null } : null;
    const canSeeAll = actor.isAdmin || actor.permissions.has(PERMISSIONS.SALES_VIEW_ALL);
    if (query.mine || !canSeeAll) where.cashierId = actor.id;
    const { items, total } = await saleRepository.list({
      where,
      orderBy: [
        { heldAt: { sort: query.sortOrder, nulls: 'last' } },
        { createdAt: query.sortOrder },
      ],
      ...toSkipTake(query),
    });
    return { items: items.map(toSaleSummaryDto), pagination: buildPaginationMeta(query, total) };
  },

  async getCart(id: string, actor: AuthUser) {
    const sale = await loadSale(id, actor);
    if (sale.status !== 'HELD')
      throw AppError.unprocessable('SALE_NOT_OPEN', 'This sale is no longer open');
    return toSaleDto(sale, canSeeCost(actor));
  },

  async addItem(id: string, line: LineInput, actor: AuthUser) {
    assertDiscountAllowed(actor, Boolean(line.discount));
    await withTransaction(async (tx) => {
      await lockCart(tx, id, actor);
      await addLine(tx, id, line);
      await recalculateCart(tx, id);
    }, SALE_TX);
    return saleDto(id, actor);
  },

  async updateItem(id: string, itemId: string, input: UpdateCartItemInput, actor: AuthUser) {
    if (input.discount) assertDiscountAllowed(actor, true);
    await withTransaction(async (tx) => {
      await lockCart(tx, id, actor);
      const item = (await saleRepository.findItems(id, tx)).find((i) => i.id === itemId);
      if (!item) throw AppError.notFound('Cart item');
      const data: Prisma.SaleItemUncheckedUpdateInput = {};
      // For a package line the quantity is in packages; it is stored in base units.
      if (input.quantity !== undefined) {
        data.quantity = toDecimal(input.quantity).times(
          item.packagingId ? item.packagingFactor : 1,
        );
      }
      if (input.discount !== undefined) {
        data.discountType = input.discount?.type ?? null;
        data.discountValue = input.discount ? toDecimal(input.discount.value) : null;
      }
      await saleRepository.updateItem(itemId, data, tx);
      await recalculateCart(tx, id);
    }, SALE_TX);
    return saleDto(id, actor);
  },

  async removeItem(id: string, itemId: string, actor: AuthUser) {
    await withTransaction(async (tx) => {
      await lockCart(tx, id, actor);
      const item = (await saleRepository.findItems(id, tx)).find((i) => i.id === itemId);
      if (!item) throw AppError.notFound('Cart item');
      await saleRepository.deleteItem(itemId, tx);
      await recalculateCart(tx, id);
    }, SALE_TX);
    return saleDto(id, actor);
  },

  async updateCart(id: string, input: UpdateCartInput, actor: AuthUser) {
    if (input.orderDiscount) assertDiscountAllowed(actor, true);
    if (input.customerId) await loadCustomer(input.customerId, prisma);
    await withTransaction(async (tx) => {
      await lockCart(tx, id, actor);
      const data: Prisma.SaleUncheckedUpdateInput = {};
      if (input.customerId !== undefined) data.customerId = input.customerId;
      if (input.note !== undefined) data.note = input.note;
      if (input.orderDiscount !== undefined) {
        data.orderDiscountType = input.orderDiscount?.type ?? null;
        data.orderDiscountValue = input.orderDiscount ? toDecimal(input.orderDiscount.value) : null;
      }
      await saleRepository.update(id, data, tx);
      await recalculateCart(tx, id);
    }, SALE_TX);
    return saleDto(id, actor);
  },

  async hold(id: string, label: string | undefined, actor: AuthUser) {
    await withTransaction(async (tx) => {
      await lockCart(tx, id, actor);
      await saleRepository.update(id, { heldAt: new Date(), holdLabel: label ?? null }, tx);
    }, SALE_TX);
    return saleDto(id, actor);
  },

  async resume(id: string, actor: AuthUser) {
    await withTransaction(async (tx) => {
      await lockCart(tx, id, actor);
      await saleRepository.update(id, { heldAt: null, cashierId: actor.id }, tx);
      await recalculateCart(tx, id); // prices may have changed while parked
    }, SALE_TX);
    return saleDto(id, actor);
  },

  /** Discards an open cart. Nothing was sold, so no stock or money is affected. */
  async discard(id: string, actor: AuthUser, ctx: RequestContext) {
    await withTransaction(async (tx) => {
      const cart = await lockCart(tx, id, actor);
      // Card attempts keep their audit trail: such a cart is cancelled, not deleted.
      const cardAttempts = await tx.cardPayment.groupBy({
        by: ['status'],
        where: { saleId: id },
        _count: true,
      });
      if (
        cardAttempts.some((a) => ['PENDING', 'APPROVED', 'PARTIALLY_REFUNDED'].includes(a.status))
      ) {
        throw new AppError(
          409,
          'CARD_PAYMENT_IN_PROGRESS',
          'A card payment for this cart is in progress or approved',
        );
      }
      if (cardAttempts.length > 0) {
        await saleRepository.update(
          id,
          { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: 'Cart discarded' },
          tx,
        );
      } else {
        await saleRepository.delete(id, tx);
      }
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.CART_DISCARDED,
        entityType: 'Sale',
        entityId: id,
        branchId: cart.branchId,
      });
    }, SALE_TX);
  },

  /**
   * Locks and re-prices an open cart inside `tx` (before charging a card for
   * it). The lock stops two card payments starting for the same cart at once.
   */
  async lockAndPriceCart(tx: TxClient, id: string, actor: AuthUser) {
    const cart = await lockCart(tx, id, actor);
    await recalculateCart(tx, id);
    const sale = await tx.sale.findUniqueOrThrow({
      where: { id },
      select: { grandTotal: true, cashierId: true, _count: { select: { items: true } } },
    });
    return {
      branchId: cart.branchId,
      cashierId: sale.cashierId,
      grandTotal: sale.grandTotal,
      itemCount: sale._count.items,
    };
  },

  async checkoutCart(
    id: string,
    input: {
      payments: Array<TenderInputBody & { cardPaymentId?: string | null }>;
      note?: string | null | undefined;
    },
    idempotencyKey: string | null,
    actor: AuthUser,
    ctx: RequestContext,
  ) {
    const replay = await findReplay(idempotencyKey, actor);
    if (replay) return { sale: await saleDto(replay, actor), replayed: true };
    try {
      await withTransaction(async (tx) => {
        const cart = await lockCart(tx, id, actor);
        const branch = await branchRepository.findBasic(cart.branchId, tx);
        if (!branch?.isActive)
          throw AppError.unprocessable('BRANCH_INACTIVE', 'Branch is inactive');
        // A card (web form or phone tap) may be charging this cart right now:
        // completing it some other way could make the customer pay twice.
        const card = await tx.cardPayment.findFirst({
          where: { saleId: id, status: { in: ['PENDING', 'APPROVED'] } },
          select: { id: true },
        });
        if (card && !input.payments.some((p) => p.cardPaymentId === card.id)) {
          throw new AppError(
            409,
            'CARD_PAYMENT_IN_PROGRESS',
            'A card payment for this cart is in progress or approved',
            { cardPaymentId: card.id },
          );
        }
        const sale = await tx.sale.findUniqueOrThrow({
          where: { id },
          select: { customerId: true, orderDiscountType: true, orderDiscountValue: true },
        });
        // Re-sync packaging snapshots first (a package may have been removed while parked).
        await recalculateCart(tx, id);
        const items = await saleRepository.findItems(id, tx);
        await completeSale(
          tx,
          {
            saleId: id,
            branch,
            customerId: sale.customerId,
            lines: items.map(storedLine),
            orderDiscount:
              sale.orderDiscountType && sale.orderDiscountValue
                ? { type: sale.orderDiscountType, value: sale.orderDiscountValue }
                : null,
            payments: input.payments,
            note: input.note,
            idempotencyKey,
          },
          actor,
          ctx,
        );
      }, SALE_TX);
    } catch (error) {
      if (idempotencyKey && isIdempotencyConflict(error)) {
        const winner = await findReplay(idempotencyKey, actor);
        if (winner) return { sale: await saleDto(winner, actor), replayed: true };
      }
      throw error;
    }
    return { sale: await saleDto(id, actor), replayed: false };
  },
};

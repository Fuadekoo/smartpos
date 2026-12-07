import { fuzzyIds } from '../utils/fuzzySearch.js';
import type { TxClient } from '../config/database.js';
import { Prisma } from '../generated/prisma/client.js';
import { branchRepository } from '../repositories/branch.repository.js';
import {
  purchaseRepository,
  type PurchaseRecord,
  type PurchaseSummaryRecord,
} from '../repositories/purchase.repository.js';
import { supplierRepository } from '../repositories/supplier.repository.js';
import type { AuthUser, RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { assertBranchAccess, branchScope, resolveBranchId } from '../utils/branchAccess.js';
import {
  Decimal,
  formatCost,
  formatMoney,
  formatQuantity,
  roundCost,
  roundMoney,
  roundQuantity,
  toDecimal,
} from '../utils/decimal.js';
import { buildPaginationMeta, toSkipTake } from '../utils/pagination.js';
import { formatDateOnly, toDateOnly } from '../utils/time.js';
import { withTransaction } from '../utils/transaction.js';
import type {
  CreatePurchaseInput,
  ListPurchasesQuery,
  UpdatePurchaseInput,
} from '../validators/purchase.validator.js';
import { AUDIT_ACTIONS, auditService } from './audit.service.js';
import { nextDocumentNumber } from './documentNumber.service.js';
import { calculatePurchase, type CalculatedPurchaseLine } from './purchaseCalculator.service.js';

export const PURCHASE_TX = {
  isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
  timeoutMs: 60_000,
};

type ItemLike = {
  id: string;
  quantityOrdered: Prisma.Decimal;
  unitCost: Prisma.Decimal;
  discountAmount: Prisma.Decimal;
  taxRate: Prisma.Decimal;
  taxAmount: Prisma.Decimal;
  lineTotal: Prisma.Decimal;
  packagingFactor: Prisma.Decimal;
};

const ONE = new Decimal(1);

/** True when the line was ordered in a package (crate, carton…) rather than base units. */
const isPackaged = (i: { packagingFactor: Prisma.Decimal }) => !i.packagingFactor.equals(ONE);

/**
 * Value of a stored line before discount. Packaged lines were priced per
 * package, so their exact value is recovered from the stored totals instead of
 * base quantity × the (rounded) base unit cost.
 */
function storedGross(i: ItemLike): Decimal {
  return isPackaged(i)
    ? i.lineTotal.minus(i.taxAmount).plus(i.discountAmount)
    : roundMoney(i.quantityOrdered.times(i.unitCost));
}

/** Cost of one package (or one base unit for unpackaged lines), as priced on the order. */
function packageUnitCost(i: ItemLike): Decimal {
  if (!isPackaged(i)) return i.unitCost;
  const packages = i.quantityOrdered.dividedBy(i.packagingFactor);
  return roundCost(storedGross(i).dividedBy(packages));
}

/**
 * Recomputes landed cost/payable per stored line. Lines are ordered by id so
 * the cent-exact allocation is identical every time it is recomputed.
 */
export function purchaseLineValues(
  purchase: {
    shippingCost: Prisma.Decimal;
    otherCharges: Prisma.Decimal;
    discountAmount: Prisma.Decimal;
  },
  items: ItemLike[],
): Map<string, CalculatedPurchaseLine> {
  const ordered = [...items].sort((a, b) => a.id.localeCompare(b.id));
  const calc = calculatePurchase(
    ordered.map((i) => ({
      quantity: i.quantityOrdered,
      unitCost: i.unitCost,
      discountAmount: i.discountAmount,
      taxRate: i.taxRate,
      gross: storedGross(i),
    })),
    {
      shippingCost: purchase.shippingCost,
      otherCharges: purchase.otherCharges,
      discountAmount: purchase.discountAmount,
    },
  );
  return new Map(ordered.map((item, index) => [item.id, calc.lines[index]!]));
}

const name = (p: { id: string; firstName: string; lastName: string } | null) =>
  p ? { id: p.id, name: `${p.firstName} ${p.lastName}` } : null;

export function toPurchaseDto(p: PurchaseRecord) {
  const values = purchaseLineValues(p, p.items);
  return {
    id: p.id,
    purchaseNumber: p.purchaseNumber,
    status: p.status,
    paymentStatus: p.paymentStatus,
    supplier: p.supplier,
    branch: p.branch,
    supplierInvoiceNumber: p.supplierInvoiceNumber,
    supplierInvoiceDate: formatDateOnly(p.supplierInvoiceDate),
    orderDate: p.orderDate,
    expectedDate: formatDateOnly(p.expectedDate),
    items: p.items.map((i) => {
      const outstanding = Decimal.max(i.quantityOrdered.minus(i.quantityReceived), 0);
      const inPackages = (q: Decimal) =>
        formatQuantity(roundQuantity(q.dividedBy(i.packagingFactor)));
      return {
        id: i.id,
        product: {
          id: i.product.id,
          name: i.product.name,
          sku: i.product.sku,
          trackBatches: i.product.trackBatches,
          trackExpiry: i.product.trackExpiry,
          unit: i.product.unit,
          packagings: i.product.packagings.map((pk) => ({
            id: pk.id,
            name: pk.name,
            factor: formatQuantity(pk.factor),
            purchasePrice: pk.purchasePrice ? formatCost(pk.purchasePrice) : null,
            isDefaultPurchase: pk.isDefaultPurchase,
          })),
        },
        packaging: isPackaged(i)
          ? {
              id: i.packagingId,
              name: i.packagingName ?? 'Package',
              factor: formatQuantity(i.packagingFactor),
            }
          : null,
        // Quantities and unitCost are in the product's base unit (stock unit).
        quantityOrdered: formatQuantity(i.quantityOrdered),
        quantityReceived: formatQuantity(i.quantityReceived),
        quantityReturned: formatQuantity(i.quantityReturned),
        quantityOutstanding: formatQuantity(outstanding),
        unitCost: formatCost(i.unitCost),
        // The same figures in packages (equal to the above for unpackaged lines).
        packageQuantityOrdered: inPackages(i.quantityOrdered),
        packageQuantityReceived: inPackages(i.quantityReceived),
        packageQuantityReturned: inPackages(i.quantityReturned),
        packageQuantityOutstanding: inPackages(outstanding),
        packageUnitCost: formatCost(packageUnitCost(i)),
        discountAmount: formatMoney(i.discountAmount),
        taxRate: formatQuantity(i.taxRate),
        taxAmount: formatMoney(i.taxAmount),
        lineTotal: formatMoney(i.lineTotal),
        landedUnitCost: formatCost(values.get(i.id)!.landedUnitCost),
      };
    }),
    totals: {
      subtotal: formatMoney(p.subtotal),
      discountAmount: formatMoney(p.discountAmount),
      taxTotal: formatMoney(p.taxTotal),
      shippingCost: formatMoney(p.shippingCost),
      otherCharges: formatMoney(p.otherCharges),
      grandTotal: formatMoney(p.grandTotal),
      receivedTotal: formatMoney(p.receivedTotal),
      returnedTotal: formatMoney(p.returnedTotal),
      amountPaid: formatMoney(p.amountPaid),
      amountDue: formatMoney(p.amountDue),
    },
    receipts: p.goodsReceipts.map((r) => ({
      id: r.id,
      receiptNumber: r.receiptNumber,
      totalCost: formatMoney(r.totalCost),
      receivedAt: r.receivedAt,
    })),
    returns: p.returns.map((r) => ({
      id: r.id,
      returnNumber: r.returnNumber,
      totalAmount: formatMoney(r.totalAmount),
      createdAt: r.createdAt,
    })),
    payments: p.payments.map((x) => ({
      id: x.id,
      paymentNumber: x.paymentNumber,
      amount: formatMoney(x.amount),
      method: x.method,
      paidAt: x.paidAt,
    })),
    note: p.note,
    createdBy: name(p.createdBy)!,
    approvedBy: name(p.approvedBy),
    approvedAt: p.approvedAt,
    receivedAt: p.receivedAt,
    cancelledAt: p.cancelledAt,
    cancelReason: p.cancelReason,
    createdAt: p.createdAt,
  };
}

export function toPurchaseSummaryDto(p: PurchaseSummaryRecord) {
  return {
    id: p.id,
    purchaseNumber: p.purchaseNumber,
    status: p.status,
    paymentStatus: p.paymentStatus,
    supplier: p.supplier,
    branch: p.branch,
    supplierInvoiceNumber: p.supplierInvoiceNumber,
    orderDate: p.orderDate,
    expectedDate: formatDateOnly(p.expectedDate),
    itemCount: p._count.items,
    grandTotal: formatMoney(p.grandTotal),
    receivedTotal: formatMoney(p.receivedTotal),
    amountPaid: formatMoney(p.amountPaid),
    amountDue: formatMoney(p.amountDue),
  };
}

/**
 * Recomputes what is owed on a purchase and its payment status.
 *  amountDue = value received − value returned − paid (never below zero)
 *  Target for "PAID" = received − returned once the order is fully received
 *  or closed, otherwise the ordered total − returned.
 */
export async function settlePurchase(tx: TxClient, purchaseId: string): Promise<void> {
  const p = await tx.purchase.findUniqueOrThrow({
    where: { id: purchaseId },
    select: {
      status: true,
      grandTotal: true,
      receivedTotal: true,
      returnedTotal: true,
      amountPaid: true,
    },
  });
  const owedForGoods = p.receivedTotal.minus(p.returnedTotal);
  const amountDue = Decimal.max(owedForGoods.minus(p.amountPaid), 0);
  const finished = p.status === 'RECEIVED' || p.status === 'CLOSED';
  const target = finished ? owedForGoods : p.grandTotal.minus(p.returnedTotal);
  const paymentStatus = p.amountPaid.isZero()
    ? 'PENDING'
    : p.amountPaid.greaterThanOrEqualTo(target)
      ? 'PAID'
      : 'PARTIALLY_PAID';
  await purchaseRepository.update(purchaseId, { amountDue, paymentStatus }, tx);
}

type Charges = {
  shippingCost?: string | undefined;
  otherCharges?: string | undefined;
  discountAmount?: string | undefined;
};

/**
 * One requested line. With `packagingId`, `quantity` and `unitCost` are per
 * package (5 crates at 480.00); otherwise per base unit. `kept` re-uses the
 * stored packaging snapshot of an existing draft line (its quantity/unitCost
 * are then base values) so re-totalling a draft never changes its lines.
 */
type LineRequest = CreatePurchaseInput['items'][number] & {
  kept?: {
    packagingId: string | null;
    packagingName: string | null;
    packagingFactor: Decimal;
    gross: Decimal;
  };
};

/** Validates lines (products, units, packagings) and returns rows + totals. */
async function buildLines(tx: TxClient, items: LineRequest[], charges: Charges) {
  const products = await tx.product.findMany({
    where: { id: { in: items.map((i) => i.productId) } },
    select: {
      id: true,
      name: true,
      isActive: true,
      deletedAt: true,
      unit: { select: { name: true, abbreviation: true, allowDecimal: true } },
      taxCategory: { select: { rate: true } },
      packagings: { select: { id: true, name: true, factor: true, canPurchase: true } },
    },
  });
  const byId = new Map(products.map((p) => [p.id, p]));
  const lines = items.map((item) => {
    const product = byId.get(item.productId);
    if (!product || product.deletedAt)
      throw AppError.unprocessable('INVALID_PRODUCT', `Product ${item.productId} does not exist`);

    let packaging: { id: string | null; name: string | null; factor: Decimal } | null = null;
    let quantity = toDecimal(item.quantity);
    let unitCost = toDecimal(item.unitCost);
    let gross: Decimal | null = null;
    if (item.kept) {
      if (!item.kept.packagingFactor.equals(ONE)) {
        packaging = {
          id: item.kept.packagingId,
          name: item.kept.packagingName,
          factor: item.kept.packagingFactor,
        };
        gross = item.kept.gross;
      }
    } else if (item.packagingId) {
      const found = product.packagings.find((pk) => pk.id === item.packagingId);
      if (!found)
        throw AppError.unprocessable(
          'INVALID_PACKAGING',
          `That packaging does not belong to ${product.name}`,
        );
      if (!found.canPurchase)
        throw AppError.unprocessable(
          'PACKAGING_NOT_PURCHASABLE',
          `${product.name} is not bought by the ${found.name}`,
        );
      packaging = { id: found.id, name: found.name, factor: found.factor };
      // Request values are per package; storage stays in base units.
      gross = roundMoney(quantity.times(unitCost));
      const packages = quantity;
      quantity = packages.times(found.factor);
      unitCost = roundCost(unitCost.dividedBy(found.factor));
      if (quantity.decimalPlaces() > 3) {
        throw AppError.unprocessable(
          'INVALID_QUANTITY',
          `${packages.toString()} × ${found.name} of ${product.name} is ${quantity.toString()} ${product.unit.abbreviation}; use a quantity that comes to at most 3 decimals`,
        );
      }
    }
    if (!product.unit.allowDecimal && !quantity.isInteger()) {
      throw AppError.unprocessable(
        'WHOLE_QUANTITY_REQUIRED',
        packaging
          ? `${product.name} is bought in whole units only (${toDecimal(item.quantity).toString()} × ${packaging.name ?? 'package'} = ${quantity.toString()} ${product.unit.abbreviation})`
          : `${product.name} is bought in whole units only`,
      );
    }
    return {
      productId: item.productId,
      quantity,
      unitCost,
      gross,
      discountAmount: item.discountAmount ?? '0',
      taxRate: item.taxRate ?? product.taxCategory?.rate.toString() ?? '0',
      packaging,
    };
  });
  const calc = calculatePurchase(lines, charges);
  return { lines, calc };
}

function totalsData(calc: ReturnType<typeof calculatePurchase>, charges: Charges) {
  return {
    subtotal: calc.subtotal,
    discountAmount: charges.discountAmount ?? '0',
    taxTotal: calc.taxTotal,
    shippingCost: charges.shippingCost ?? '0',
    otherCharges: charges.otherCharges ?? '0',
    grandTotal: calc.grandTotal,
  };
}

function itemRows(
  purchaseId: string,
  lines: Awaited<ReturnType<typeof buildLines>>['lines'],
  calc: ReturnType<typeof calculatePurchase>,
) {
  return lines.map((line, index) => {
    const c = calc.lines[index]!;
    return {
      purchaseId,
      productId: line.productId,
      quantityOrdered: c.quantity,
      unitCost: c.unitCost,
      discountAmount: c.discountAmount,
      taxRate: c.taxRate,
      taxAmount: c.taxAmount,
      lineTotal: c.lineTotal,
      packagingId: line.packaging?.id ?? null,
      packagingName: line.packaging?.name ?? null,
      packagingFactor: line.packaging?.factor ?? ONE,
    };
  });
}

async function loadAccessible(id: string, actor: AuthUser): Promise<PurchaseRecord> {
  const purchase = await purchaseRepository.findById(id);
  if (!purchase) throw AppError.notFound('Purchase');
  assertBranchAccess(actor, purchase.branchId);
  return purchase;
}

async function lockFor(tx: TxClient, id: string, actor: AuthUser, allowed: string[]) {
  const locked = await purchaseRepository.lock(tx, id);
  if (!locked) throw AppError.notFound('Purchase');
  assertBranchAccess(actor, locked.branchId);
  if (!allowed.includes(locked.status)) {
    throw AppError.unprocessable(
      'INVALID_PURCHASE_STATUS',
      `Purchase is ${locked.status}; expected ${allowed.join(' or ')}`,
    );
  }
  return locked;
}

export const purchaseService = {
  async list(query: ListPurchasesQuery, actor: AuthUser) {
    const where: Prisma.PurchaseWhereInput = {};
    const scope = branchScope(actor, query.branchId);
    if (scope) where.branchId = scope;
    if (query.supplierId) where.supplierId = query.supplierId;
    if (query.status) where.status = query.status;
    if (query.paymentStatus) where.paymentStatus = query.paymentStatus;
    if (query.from || query.to)
      where.orderDate = {
        ...(query.from ? { gte: query.from } : {}),
        ...(query.to ? { lte: query.to } : {}),
      };
    if (query.search) {
      where.OR = [
        { purchaseNumber: { contains: query.search, mode: 'insensitive' } },
        { supplierInvoiceNumber: { contains: query.search, mode: 'insensitive' } },
        { supplier: { name: { contains: query.search, mode: 'insensitive' } } },
        { supplierId: { in: await fuzzyIds('suppliers', query.search) } },
      ];
    }
    const { items, total } = await purchaseRepository.list({
      where,
      // "nulls last" is only valid on nullable columns (expectedDate).
      orderBy: [
        query.sortBy === 'expectedDate'
          ? { expectedDate: { sort: query.sortOrder, nulls: 'last' } }
          : { [query.sortBy]: query.sortOrder },
        { id: 'asc' },
      ],
      ...toSkipTake(query),
    });
    return {
      items: items.map(toPurchaseSummaryDto),
      pagination: buildPaginationMeta(query, total),
    };
  },

  async getById(id: string, actor: AuthUser) {
    return toPurchaseDto(await loadAccessible(id, actor));
  },

  async create(input: CreatePurchaseInput, actor: AuthUser, ctx: RequestContext) {
    const branchId = resolveBranchId(actor, input.branchId);
    const branch = await branchRepository.findBasic(branchId);
    if (!branch?.isActive)
      throw AppError.unprocessable('BRANCH_INACTIVE', 'Branch does not exist or is inactive');
    const supplier = await supplierRepository.findById(input.supplierId);
    if (!supplier) throw AppError.unprocessable('INVALID_SUPPLIER', 'Supplier does not exist');
    if (!supplier.isActive)
      throw AppError.unprocessable('SUPPLIER_INACTIVE', 'Supplier is inactive');

    const id = await withTransaction(async (tx) => {
      const { lines, calc } = await buildLines(tx, input.items, input);
      const purchaseNumber = await nextDocumentNumber(tx, 'PURCHASE_ORDER', branch.code);
      const created = await purchaseRepository.create(
        {
          purchaseNumber,
          supplierId: supplier.id,
          branchId,
          supplierInvoiceNumber: input.supplierInvoiceNumber ?? null,
          supplierInvoiceDate: input.supplierInvoiceDate
            ? toDateOnly(input.supplierInvoiceDate)
            : null,
          expectedDate: input.expectedDate ? toDateOnly(input.expectedDate) : null,
          dueDate: input.expectedDate ? toDateOnly(input.expectedDate) : null,
          note: input.note ?? null,
          createdById: actor.id,
          ...totalsData(calc, input),
        },
        tx,
      );
      await purchaseRepository.replaceItems(created.id, itemRows(created.id, lines, calc), tx);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.PURCHASE_CREATED,
        entityType: 'Purchase',
        entityId: created.id,
        branchId,
        metadata: {
          purchaseNumber,
          supplierId: supplier.id,
          grandTotal: calc.grandTotal.toFixed(2),
        },
      });
      return created.id;
    }, PURCHASE_TX);
    return purchaseService.getById(id, actor);
  },

  /** Drafts are fully editable; after approval, cancel and re-create instead. */
  async update(id: string, input: UpdatePurchaseInput, actor: AuthUser, ctx: RequestContext) {
    await withTransaction(async (tx) => {
      await lockFor(tx, id, actor, ['DRAFT']);
      const current = (await purchaseRepository.findById(id, tx))!;
      if (input.supplierId && input.supplierId !== current.supplierId) {
        const supplier = await supplierRepository.findById(input.supplierId, tx);
        if (!supplier?.isActive)
          throw AppError.unprocessable(
            'INVALID_SUPPLIER',
            'Supplier does not exist or is inactive',
          );
      }
      const charges = {
        shippingCost: input.shippingCost ?? current.shippingCost.toString(),
        otherCharges: input.otherCharges ?? current.otherCharges.toString(),
        discountAmount: input.discountAmount ?? current.discountAmount.toString(),
      };
      const items: LineRequest[] =
        input.items ??
        current.items.map((i) => ({
          productId: i.productId,
          quantity: i.quantityOrdered.toString(),
          unitCost: i.unitCost.toString(),
          discountAmount: i.discountAmount.toString(),
          taxRate: i.taxRate.toString(),
          kept: {
            packagingId: i.packagingId,
            packagingName: i.packagingName,
            packagingFactor: i.packagingFactor,
            gross: storedGross(i),
          },
        }));
      const { lines, calc } = await buildLines(tx, items, charges);
      await purchaseRepository.update(
        id,
        {
          ...totalsData(calc, charges),
          ...(input.supplierId ? { supplierId: input.supplierId } : {}),
          ...(input.supplierInvoiceNumber !== undefined
            ? { supplierInvoiceNumber: input.supplierInvoiceNumber }
            : {}),
          ...(input.supplierInvoiceDate !== undefined
            ? {
                supplierInvoiceDate: input.supplierInvoiceDate
                  ? toDateOnly(input.supplierInvoiceDate)
                  : null,
              }
            : {}),
          ...(input.expectedDate !== undefined
            ? { expectedDate: toDateOnly(input.expectedDate) }
            : {}),
          ...(input.note !== undefined ? { note: input.note } : {}),
        },
        tx,
      );
      await purchaseRepository.replaceItems(id, itemRows(id, lines, calc), tx);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.PURCHASE_UPDATED,
        entityType: 'Purchase',
        entityId: id,
        branchId: current.branchId,
        oldValues: { grandTotal: current.grandTotal.toFixed(2) },
        newValues: { grandTotal: calc.grandTotal.toFixed(2) },
      });
    }, PURCHASE_TX);
    return purchaseService.getById(id, actor);
  },

  /** Approves a draft, turning it into an order the supplier can deliver against. */
  async approve(id: string, actor: AuthUser, ctx: RequestContext) {
    await withTransaction(async (tx) => {
      const locked = await lockFor(tx, id, actor, ['DRAFT']);
      await purchaseRepository.update(
        id,
        { status: 'ORDERED', approvedById: actor.id, approvedAt: new Date() },
        tx,
      );
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.PURCHASE_APPROVED,
        entityType: 'Purchase',
        entityId: id,
        branchId: locked.branchId,
      });
    }, PURCHASE_TX);
    return purchaseService.getById(id, actor);
  },

  /** Cancels an order that has not been received or paid. */
  async cancel(id: string, reason: string, actor: AuthUser, ctx: RequestContext) {
    await withTransaction(async (tx) => {
      const locked = await lockFor(tx, id, actor, ['DRAFT', 'ORDERED']);
      const current = await tx.purchase.findUniqueOrThrow({
        where: { id },
        select: { amountPaid: true },
      });
      if (current.amountPaid.greaterThan(0)) {
        throw AppError.unprocessable(
          'PAYMENTS_EXIST',
          'This order has payments; settle them with the supplier first',
        );
      }
      await purchaseRepository.update(
        id,
        { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason },
        tx,
      );
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.PURCHASE_CANCELLED,
        entityType: 'Purchase',
        entityId: id,
        branchId: locked.branchId,
        metadata: { reason },
      });
    }, PURCHASE_TX);
    return purchaseService.getById(id, actor);
  },

  /** Closes a partially received order: the rest will not be delivered. */
  async close(id: string, reason: string, actor: AuthUser, ctx: RequestContext) {
    await withTransaction(async (tx) => {
      const locked = await lockFor(tx, id, actor, ['PARTIALLY_RECEIVED']);
      await purchaseRepository.update(id, { status: 'CLOSED', cancelReason: reason }, tx);
      await settlePurchase(tx, id);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.PURCHASE_CLOSED,
        entityType: 'Purchase',
        entityId: id,
        branchId: locked.branchId,
        metadata: { reason },
      });
    }, PURCHASE_TX);
    return purchaseService.getById(id, actor);
  },
};

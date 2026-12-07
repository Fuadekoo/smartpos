import { PERMISSIONS } from '../constants/permissions.js';
import type { Prisma } from '../generated/prisma/client.js';
import { cashShiftRepository } from '../repositories/cashShift.repository.js';
import { paymentRepository, saleRepository } from '../repositories/sale.repository.js';
import type { AuthUser, RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { assertBranchAccess, branchScope } from '../utils/branchAccess.js';
import { formatMoney, sum, toDecimal } from '../utils/decimal.js';
import { buildPaginationMeta, toSkipTake } from '../utils/pagination.js';
import { withTransaction } from '../utils/transaction.js';
import type { ListPaymentsQuery, ListSalesQuery } from '../validators/pos.validator.js';
import { AUDIT_ACTIONS, auditService } from './audit.service.js';
import { cashDrawerService } from './cashDrawer.service.js';
import { customerAccountService } from './customerAccount.service.js';
import { cardPaymentService } from './cardPayment.service.js';
import { SALE_TX, toSaleDto, toSaleSummaryDto } from './pos.service.js';
import { canSeeCost } from './product.service.js';
import { buildReceipt, renderReceiptHtml, renderReceiptText } from './receipt.service.js';
import { settingsService } from './settings.service.js';
import { stockLedger, type MovementRequest } from './stockLedger.service.js';
import { supervisorAuthService, type SupervisorCredentials } from './supervisorAuth.service.js';

const canViewAll = (actor: AuthUser) =>
  actor.isAdmin || actor.permissions.has(PERMISSIONS.SALES_VIEW_ALL);

async function loadVisibleSale(id: string, actor: AuthUser) {
  const sale = await saleRepository.findById(id);
  if (!sale) throw AppError.notFound('Sale');
  assertBranchAccess(actor, sale.branchId);
  // Cashiers with only sales:view see their own sales.
  if (!canViewAll(actor) && sale.cashierId !== actor.id) throw AppError.notFound('Sale');
  return sale;
}

export const saleService = {
  async list(query: ListSalesQuery, actor: AuthUser) {
    const where: Prisma.SaleWhereInput = { status: query.status ?? { not: 'HELD' } };
    const scope = branchScope(actor, query.branchId);
    if (scope) where.branchId = scope;
    if (!canViewAll(actor)) where.cashierId = actor.id;
    else if (query.cashierId) where.cashierId = query.cashierId;
    if (query.customerId) where.customerId = query.customerId;
    if (query.paymentStatus) where.paymentStatus = query.paymentStatus;
    if (query.from || query.to) {
      where.completedAt = {
        ...(query.from ? { gte: query.from } : {}),
        ...(query.to ? { lte: query.to } : {}),
      };
    }
    if (query.search) {
      where.OR = [
        { invoiceNumber: { contains: query.search, mode: 'insensitive' } },
        { receiptNumber: { contains: query.search, mode: 'insensitive' } },
      ];
    }
    const { items, total } = await saleRepository.list({
      where,
      // "nulls last" is only valid on nullable columns (completedAt).
      orderBy: [
        query.sortBy === 'completedAt'
          ? { completedAt: { sort: query.sortOrder, nulls: 'last' } }
          : { [query.sortBy]: query.sortOrder },
        { id: 'asc' },
      ],
      ...toSkipTake(query),
    });
    return { items: items.map(toSaleSummaryDto), pagination: buildPaginationMeta(query, total) };
  },

  async getById(id: string, actor: AuthUser) {
    return toSaleDto(await loadVisibleSale(id, actor), canSeeCost(actor));
  },

  async receipt(id: string, format: 'json' | 'text' | 'html', width: number, actor: AuthUser) {
    const sale = await loadVisibleSale(id, actor);
    if (!sale.receiptNumber)
      throw AppError.unprocessable(
        'SALE_NOT_COMPLETED',
        'Receipts are available for completed sales',
      );
    const receipt = await buildReceipt(sale);
    if (format === 'text')
      return { contentType: 'text/plain; charset=utf-8', body: renderReceiptText(receipt, width) };
    if (format === 'html')
      return { contentType: 'text/html; charset=utf-8', body: renderReceiptHtml(receipt) };
    return { contentType: 'application/json', body: receipt };
  },

  /**
   * Voids a completed sale: stock returns to the batches it came from, money
   * paid is refunded (recorded as REFUND payments), credit and loyalty points
   * are reversed. Sales with returns must be handled through returns instead.
   */
  async cancel(
    id: string,
    reason: string,
    authorization: SupervisorCredentials | undefined,
    actor: AuthUser,
    ctx: RequestContext,
  ) {
    await withTransaction(async (tx) => {
      const locked = await saleRepository.lock(tx, id);
      if (!locked) throw AppError.notFound('Sale');
      assertBranchAccess(actor, locked.branchId);
      if (locked.status !== 'COMPLETED') {
        throw AppError.unprocessable(
          'SALE_NOT_CANCELLABLE',
          locked.status === 'CANCELLED'
            ? 'Sale is already cancelled'
            : 'Only completed sales without returns can be cancelled',
        );
      }

      const requiresAuth = await settingsService.get(
        'sales.cancellationRequiresAuthorization',
        locked.branchId,
        tx,
      );
      let authorizedById = actor.id;
      if (requiresAuth || locked.cashierId !== actor.id) {
        authorizedById = await supervisorAuthService.authorize(
          actor,
          PERMISSIONS.SALES_CANCEL,
          locked.branchId,
          authorization,
          ctx,
          'SALE_CANCEL',
        );
      }

      const sale = (await saleRepository.findById(id, tx))!;

      // Stock back to the original batches at original cost.
      const movements: MovementRequest[] = sale.items.flatMap((item) => {
        const base = {
          direction: 'IN' as const,
          branchId: sale.branchId,
          productId: item.productId,
          type: 'SALE_CANCELLATION' as const,
          referenceType: 'SALE' as const,
          referenceId: sale.id,
          referenceNo: sale.invoiceNumber,
          note: `Cancelled: ${reason}`,
          performedById: actor.id,
        };
        return item.batches.length
          ? item.batches.map((b) => ({
              ...base,
              quantity: b.quantity,
              unitCost: b.unitCost,
              batch: { batchId: b.batchId },
            }))
          : [{ ...base, quantity: item.quantity, unitCost: item.unitCost }];
      });
      await stockLedger.apply(tx, movements);

      // Refund money received, method by method.
      const shift = await cashShiftRepository.findOpenForCashier(actor.id, sale.branchId, tx);
      const received = sale.payments.filter(
        (p) =>
          p.direction === 'PAYMENT' && p.status === 'COMPLETED' && p.method !== 'CUSTOMER_CREDIT',
      );
      for (const payment of received) {
        await saleRepository.createPayment(
          {
            saleId: sale.id,
            direction: 'REFUND',
            method: payment.method,
            amount: payment.amount,
            reference: payment.reference,
            provider: payment.provider,
            receivedById: actor.id,
            cashShiftId: payment.method === 'CASH' ? (shift?.id ?? null) : null,
          },
          tx,
        );
      }
      const cashRefund = sum(received.filter((p) => p.method === 'CASH').map((p) => p.amount));
      if (shift && cashRefund.greaterThan(0)) {
        await cashDrawerService.record(tx, {
          cashShiftId: shift.id,
          type: 'CASH_REFUND',
          amount: cashRefund,
          saleId: sale.id,
          referenceType: 'SALE_CANCELLATION',
          referenceId: sale.id,
          reason,
          createdById: actor.id,
        });
      }

      // Reverse account charge and loyalty.
      if (sale.customerId && sale.amountDue.greaterThan(0)) {
        await customerAccountService.credit(tx, sale.customerId, sale.amountDue, {
          entryType: 'SALE_RETURN',
          referenceType: 'SALE',
          referenceId: sale.id,
          referenceNo: sale.invoiceNumber,
          description: `Cancelled sale ${sale.invoiceNumber}`,
        });
      }
      if (sale.customerId) {
        const earned = await tx.loyaltyTransaction.aggregate({
          where: { saleId: sale.id },
          _sum: { points: true },
        });
        const net = toDecimal(earned._sum.points ?? 0);
        if (net.greaterThan(0)) {
          await customerAccountService.adjustLoyalty(
            tx,
            sale.customerId,
            net.negated(),
            'REVERSE',
            sale.id,
            `Cancelled ${sale.invoiceNumber}`,
          );
        }
      }

      await saleRepository.update(
        id,
        {
          status: 'CANCELLED',
          paymentStatus: 'REFUNDED',
          refundedAmount: sale.amountPaid,
          amountDue: 0,
          cancelledAt: new Date(),
          cancelledById: actor.id,
          cancelAuthorizedById: authorizedById,
          cancelReason: reason,
        },
        tx,
      );
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.SALE_CANCELLED,
        entityType: 'Sale',
        entityId: id,
        branchId: sale.branchId,
        metadata: {
          invoiceNumber: sale.invoiceNumber,
          grandTotal: sale.grandTotal.toFixed(2),
          refunded: sale.amountPaid.toFixed(2),
          reason,
          authorizedById,
        },
      });
    }, SALE_TX);
    // Card paid through the gateway: void (or refund) it there too.
    await cardPaymentService.syncSaleReversals(id);
    return saleService.getById(id, actor);
  },

  async listPayments(query: ListPaymentsQuery, actor: AuthUser) {
    const where: Prisma.PaymentWhereInput = {};
    const scope = branchScope(actor, query.branchId);
    if (scope) where.sale = { branchId: scope };
    if (!canViewAll(actor)) where.receivedById = actor.id;
    if (query.method) where.method = query.method;
    if (query.direction) where.direction = query.direction;
    if (query.from || query.to)
      where.paidAt = {
        ...(query.from ? { gte: query.from } : {}),
        ...(query.to ? { lte: query.to } : {}),
      };
    const { items, total } = await paymentRepository.list({
      where,
      ...toSkipTake(query),
      sortOrder: query.sortOrder,
    });
    return {
      items: items.map((p) => ({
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
        sale: { id: p.sale.id, invoiceNumber: p.sale.invoiceNumber, branch: p.sale.branch },
        saleReturn: p.saleReturn,
        receivedBy: {
          id: p.receivedBy.id,
          name: `${p.receivedBy.firstName} ${p.receivedBy.lastName}`,
        },
      })),
      pagination: buildPaginationMeta(query, total),
    };
  },
};

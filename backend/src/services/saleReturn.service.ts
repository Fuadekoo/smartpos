/**
 * Sale returns and refunds.
 *  - Refund per line = its share of what the customer actually paid for that
 *    line (after discounts, including tax). Returning the last remaining units
 *    refunds exactly what is left, so partial returns never drift by a cent.
 *  - Resellable goods go back into stock, to their original batches at their
 *    original cost; damaged/expired goods are refunded but not restocked.
 *  - On credit sales the refund first reduces what the customer still owes;
 *    only the remainder is paid out.
 */
import { PERMISSIONS } from '../constants/permissions.js';
import type { Prisma } from '../generated/prisma/client.js';
import { branchRepository } from '../repositories/branch.repository.js';
import { cashShiftRepository } from '../repositories/cashShift.repository.js';
import { saleRepository } from '../repositories/sale.repository.js';
import {
  saleReturnRepository,
  type SaleReturnRecord,
} from '../repositories/saleReturn.repository.js';
import type { AuthUser, RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { assertBranchAccess, branchScope } from '../utils/branchAccess.js';
import {
  Decimal,
  formatCost,
  formatMoney,
  formatQuantity,
  minDecimal,
  roundMoney,
  sum,
  toDecimal,
  ZERO,
} from '../utils/decimal.js';
import { buildPaginationMeta, toSkipTake } from '../utils/pagination.js';
import { withTransaction } from '../utils/transaction.js';
import type { CreateReturnInput, ListReturnsQuery } from '../validators/pos.validator.js';
import { AUDIT_ACTIONS, auditService } from './audit.service.js';
import { cashDrawerService } from './cashDrawer.service.js';
import { customerAccountService } from './customerAccount.service.js';
import { nextDocumentNumber } from './documentNumber.service.js';
import { SALE_TX } from './pos.service.js';
import { canSeeCost } from './product.service.js';
import { settingsService } from './settings.service.js';
import { stockLedger, type MovementRequest } from './stockLedger.service.js';
import { supervisorAuthService } from './supervisorAuth.service.js';
import { cardPaymentService } from './cardPayment.service.js';

const name = (p: { id: string; firstName: string; lastName: string } | null) =>
  p ? { id: p.id, name: `${p.firstName} ${p.lastName}` } : null;

export function toSaleReturnDto(r: SaleReturnRecord, showCost: boolean) {
  return {
    id: r.id,
    returnNumber: r.returnNumber,
    sale: r.sale,
    branch: r.branch,
    customer: r.customer,
    reason: r.reason,
    refundMethod: r.refundMethod,
    totals: {
      subtotal: formatMoney(r.subtotal),
      discountTotal: formatMoney(r.discountTotal),
      taxTotal: formatMoney(r.taxTotal),
      totalRefund: formatMoney(r.totalRefund),
      costTotal: showCost ? formatMoney(r.costTotal) : null,
    },
    items: r.items.map((i) => ({
      id: i.id,
      saleItemId: i.saleItemId,
      productId: i.productId,
      productName: i.product.name,
      sku: i.product.sku,
      batch: i.batch,
      /** Always base units; `packaging` tells how the line was sold (1 crate = 24). */
      quantity: formatQuantity(i.quantity),
      packaging: i.saleItem.packagingName
        ? {
            name: i.saleItem.packagingName,
            factor: formatQuantity(i.saleItem.packagingFactor),
          }
        : null,
      unitPrice: formatMoney(i.unitPrice),
      taxAmount: formatMoney(i.taxAmount),
      lineTotal: formatMoney(i.lineTotal),
      unitCost: showCost ? formatCost(i.unitCost) : null,
      condition: i.condition,
      restocked: i.restocked,
    })),
    payouts: r.payments.map((p) => ({
      method: p.method,
      amount: formatMoney(p.amount),
      reference: p.reference,
    })),
    processedBy: name(r.processedBy)!,
    authorizedBy: name(r.authorizedBy),
    createdAt: r.createdAt,
  };
}

/** Proportional share of `total` for `part` of `whole`, or the exact remainder when returning the rest. */
function share(
  total: Decimal,
  already: Decimal,
  part: Decimal,
  whole: Decimal,
  isLast: boolean,
): Decimal {
  return isLast ? total.minus(already) : roundMoney(total.times(part).dividedBy(whole));
}

export const saleReturnService = {
  async create(input: CreateReturnInput, actor: AuthUser, ctx: RequestContext) {
    const returnId = await withTransaction(async (tx) => {
      const locked = await saleRepository.lock(tx, input.saleId);
      if (!locked) throw AppError.notFound('Sale');
      assertBranchAccess(actor, locked.branchId);
      if (!['COMPLETED', 'PARTIALLY_RETURNED'].includes(locked.status)) {
        throw AppError.unprocessable(
          'SALE_NOT_RETURNABLE',
          `A ${locked.status.toLowerCase()} sale cannot be returned`,
        );
      }
      const authorizedById = await supervisorAuthService.authorize(
        actor,
        PERMISSIONS.SALES_RETURN,
        locked.branchId,
        input.authorization,
        ctx,
        'SALE_RETURN',
      );

      const sale = (await saleRepository.findById(input.saleId, tx))!;
      const windowDays = await settingsService.get('sales.returnWindowDays', sale.branchId, tx);
      const deadline = new Date(sale.completedAt!.getTime() + windowDays * 86_400_000);
      if (new Date() > deadline && !input.overrideReturnWindow) {
        throw AppError.unprocessable(
          'RETURN_WINDOW_EXPIRED',
          `Returns are accepted within ${windowDays} days of purchase`,
          {
            completedAt: sale.completedAt,
            returnWindowDays: windowDays,
          },
        );
      }
      if (input.refundMethod === 'CUSTOMER_CREDIT' && !sale.customerId) {
        throw AppError.unprocessable(
          'CUSTOMER_REQUIRED',
          'Refunds to account need a sale with a customer',
        );
      }
      if (
        ['BANK_TRANSFER', 'MOBILE_MONEY'].includes(input.refundMethod) &&
        !input.refundReference
      ) {
        throw AppError.unprocessable(
          'PAYMENT_REFERENCE_REQUIRED',
          `${input.refundMethod} refunds require a transaction reference`,
        );
      }

      // Aggregate requested quantities per sale line.
      const requested = new Map<
        string,
        { quantity: Decimal; condition: CreateReturnInput['items'][number]['condition'] }
      >();
      for (const item of input.items) {
        const current = requested.get(item.saleItemId);
        if (current && current.condition !== item.condition) {
          throw AppError.badRequest('Return each sale line with a single condition per request');
        }
        requested.set(item.saleItemId, {
          quantity: (current?.quantity ?? ZERO).plus(item.quantity),
          condition: item.condition,
        });
      }

      const previous = await saleReturnRepository.previousReturns(sale.id, tx);
      const units = await tx.product.findMany({
        where: { id: { in: sale.items.map((i) => i.productId) } },
        select: { id: true, unit: { select: { allowDecimal: true } } },
      });
      const allowDecimal = new Map(units.map((u) => [u.id, u.unit.allowDecimal]));

      const returnNumber = await nextDocumentNumber(
        tx,
        'SALE_RETURN',
        (await branchRepository.findBasic(sale.branchId, tx))!.code,
      );
      const created = await saleReturnRepository.create(
        {
          returnNumber,
          saleId: sale.id,
          branchId: sale.branchId,
          customerId: sale.customerId,
          processedById: actor.id,
          authorizedById,
          reason: input.reason,
          subtotal: 0,
          totalRefund: 0,
          refundMethod: input.refundMethod,
        },
        tx,
      );

      const returnItems: Prisma.SaleReturnItemCreateManyInput[] = [];
      const restock: MovementRequest[] = [];
      let allReturned = true;

      for (const item of sale.items) {
        const req = requested.get(item.id);
        const prior = previous.filter((p) => p.saleItemId === item.id);
        const priorQty = sum(prior.map((p) => p.quantity));
        const remaining = item.quantity.minus(priorQty);
        if (!req) {
          if (remaining.greaterThan(0)) allReturned = false;
          continue;
        }
        requested.delete(item.id);
        if (req.quantity.greaterThan(remaining)) {
          throw AppError.unprocessable(
            'INVALID_RETURN_QUANTITY',
            `Cannot return more ${item.productName} than was sold`,
            {
              saleItemId: item.id,
              sold: item.quantity.toString(),
              alreadyReturned: priorQty.toString(),
              requested: req.quantity.toString(),
            },
          );
        }
        if (allowDecimal.get(item.productId) === false && !req.quantity.isInteger()) {
          throw AppError.unprocessable(
            'WHOLE_QUANTITY_REQUIRED',
            `${item.productName} is returned in whole units only`,
          );
        }
        const isLast = req.quantity.equals(remaining);
        if (!isLast) allReturned = false;

        const lineTotal = share(
          item.lineTotal,
          sum(prior.map((p) => p.lineTotal)),
          req.quantity,
          item.quantity,
          isLast,
        );
        const taxAmount = share(
          item.taxAmount,
          sum(prior.map((p) => p.taxAmount)),
          req.quantity,
          item.quantity,
          isLast,
        );
        const discountAmount = share(
          item.discountAmount,
          sum(prior.map((p) => p.discountAmount)),
          req.quantity,
          item.quantity,
          isLast,
        );
        const resellable = req.condition === 'RESELLABLE';

        // Split across the batches the line was sold from (oldest allocation first),
        // skipping quantities already restocked to each batch.
        const portions: Array<{ batchId: string | null; quantity: Decimal; unitCost: Decimal }> =
          [];
        if (item.batches.length) {
          let left = req.quantity;
          for (const alloc of item.batches) {
            if (left.lessThanOrEqualTo(0)) break;
            const usedBefore = sum(
              prior.filter((p) => p.batchId === alloc.batchId).map((p) => p.quantity),
            );
            const free = alloc.quantity.minus(usedBefore);
            const take = minDecimal(free, left);
            if (take.greaterThan(0)) {
              portions.push({ batchId: alloc.batchId, quantity: take, unitCost: alloc.unitCost });
              left = left.minus(take);
            }
          }
        } else {
          portions.push({ batchId: null, quantity: req.quantity, unitCost: item.unitCost });
        }

        // Money is allocated across portions exactly (last portion takes the remainder).
        let lineLeft = lineTotal;
        let taxLeft = taxAmount;
        let discLeft = discountAmount;
        portions.forEach((portion, index) => {
          const last = index === portions.length - 1;
          const pLine = last
            ? lineLeft
            : roundMoney(lineTotal.times(portion.quantity).dividedBy(req.quantity));
          const pTax = last
            ? taxLeft
            : roundMoney(taxAmount.times(portion.quantity).dividedBy(req.quantity));
          const pDisc = last
            ? discLeft
            : roundMoney(discountAmount.times(portion.quantity).dividedBy(req.quantity));
          lineLeft = lineLeft.minus(pLine);
          taxLeft = taxLeft.minus(pTax);
          discLeft = discLeft.minus(pDisc);
          returnItems.push({
            saleReturnId: created.id,
            saleItemId: item.id,
            productId: item.productId,
            batchId: portion.batchId,
            quantity: portion.quantity,
            unitPrice: item.unitPrice,
            discountAmount: pDisc,
            taxAmount: pTax,
            lineTotal: pLine,
            unitCost: portion.unitCost,
            condition: req.condition,
            restocked: resellable,
          });
          if (resellable) {
            restock.push({
              direction: 'IN',
              branchId: sale.branchId,
              productId: item.productId,
              quantity: portion.quantity,
              unitCost: portion.unitCost,
              type: 'SALE_RETURN',
              referenceType: 'SALE_RETURN',
              referenceId: created.id,
              referenceNo: returnNumber,
              note: input.reason,
              performedById: actor.id,
              ...(portion.batchId ? { batch: { batchId: portion.batchId } } : {}),
            });
          }
        });
        await saleRepository.updateItem(
          item.id,
          { returnedQuantity: priorQty.plus(req.quantity) },
          tx,
        );
      }

      if (requested.size > 0) {
        throw AppError.unprocessable(
          'INVALID_SALE_ITEM',
          'One or more items do not belong to this sale',
          {
            saleItemIds: [...requested.keys()],
          },
        );
      }

      await saleReturnRepository.createItems(returnItems, tx);
      if (restock.length) await stockLedger.apply(tx, restock);

      const totalRefund = sum(returnItems.map((i) => toDecimal(i.lineTotal as Prisma.Decimal)));
      const taxTotal = sum(returnItems.map((i) => toDecimal(i.taxAmount as Prisma.Decimal)));
      const discountTotal = sum(
        returnItems.map((i) => toDecimal(i.discountAmount as Prisma.Decimal)),
      );
      const costTotal = sum(
        returnItems.map((i) =>
          roundMoney(
            toDecimal(i.quantity as Prisma.Decimal).times(toDecimal(i.unitCost as Prisma.Decimal)),
          ),
        ),
      );

      // Refund: reduce the outstanding balance first, pay out the rest.
      const creditPortion = minDecimal(totalRefund, sale.amountDue);
      const payout = totalRefund.minus(creditPortion);
      if (creditPortion.greaterThan(0)) {
        await customerAccountService.credit(tx, sale.customerId!, creditPortion, {
          entryType: 'SALE_RETURN',
          referenceType: 'SALE_RETURN',
          referenceId: created.id,
          referenceNo: returnNumber,
          description: `Return ${returnNumber} against ${sale.invoiceNumber}`,
        });
      }
      if (payout.greaterThan(0)) {
        const shift =
          input.refundMethod === 'CASH'
            ? await cashShiftRepository.findOpenForCashier(actor.id, sale.branchId, tx)
            : null;
        await saleRepository.createPayment(
          {
            saleId: sale.id,
            saleReturnId: created.id,
            direction: 'REFUND',
            method: input.refundMethod,
            amount: payout,
            reference: input.refundReference ?? null,
            receivedById: actor.id,
            cashShiftId: shift?.id ?? null,
          },
          tx,
        );
        if (input.refundMethod === 'CUSTOMER_CREDIT') {
          // Store credit: the customer's balance goes down (negative = credit in their favour).
          await customerAccountService.credit(tx, sale.customerId!, payout, {
            entryType: 'REFUND',
            referenceType: 'SALE_RETURN',
            referenceId: created.id,
            referenceNo: returnNumber,
            description: `Store credit for return ${returnNumber}`,
          });
        }
        if (shift) {
          await cashDrawerService.record(tx, {
            cashShiftId: shift.id,
            type: 'CASH_REFUND',
            amount: payout,
            saleId: sale.id,
            referenceType: 'SALE_RETURN',
            referenceId: created.id,
            reason: input.reason,
            createdById: actor.id,
          });
        }
      }

      // Reverse loyalty points in proportion to the refund.
      if (sale.customerId && sale.grandTotal.greaterThan(0)) {
        const earned = await tx.loyaltyTransaction.aggregate({
          where: { saleId: sale.id, type: 'EARN' },
          _sum: { points: true },
        });
        const points = roundMoney(
          toDecimal(earned._sum.points ?? 0)
            .times(totalRefund)
            .dividedBy(sale.grandTotal),
        );
        if (points.greaterThan(0)) {
          await customerAccountService.adjustLoyalty(
            tx,
            sale.customerId,
            points.negated(),
            'REVERSE',
            sale.id,
            returnNumber,
          );
        }
      }

      const refundedAmount = sale.refundedAmount.plus(totalRefund);
      await tx.saleReturn.update({
        where: { id: created.id },
        data: {
          subtotal: totalRefund.minus(taxTotal),
          taxTotal,
          discountTotal,
          totalRefund,
          costTotal,
        },
      });
      await saleRepository.update(
        sale.id,
        {
          status: allReturned ? 'RETURNED' : 'PARTIALLY_RETURNED',
          paymentStatus: refundedAmount.greaterThanOrEqualTo(sale.grandTotal)
            ? 'REFUNDED'
            : 'PARTIALLY_REFUNDED',
          refundedAmount,
          amountDue: sale.amountDue.minus(creditPortion),
        },
        tx,
      );
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.SALE_RETURNED,
        entityType: 'SaleReturn',
        entityId: created.id,
        branchId: sale.branchId,
        metadata: {
          returnNumber,
          invoiceNumber: sale.invoiceNumber,
          totalRefund: totalRefund.toFixed(2),
          refundMethod: input.refundMethod,
          creditApplied: creditPortion.toFixed(2),
          authorizedById,
        },
      });
      return created.id;
    }, SALE_TX);
    // A card refund is sent to the gateway for card-paid sales.
    if (input.refundMethod === 'CARD') await cardPaymentService.syncSaleReversals(input.saleId);
    return saleReturnService.getById(returnId, actor);
  },

  async list(query: ListReturnsQuery, actor: AuthUser) {
    const where: Prisma.SaleReturnWhereInput = {};
    const scope = branchScope(actor, query.branchId);
    if (scope) where.branchId = scope;
    if (query.saleId) where.saleId = query.saleId;
    if (query.from || query.to)
      where.createdAt = {
        ...(query.from ? { gte: query.from } : {}),
        ...(query.to ? { lte: query.to } : {}),
      };
    if (query.search) where.returnNumber = { contains: query.search, mode: 'insensitive' };
    const { items, total } = await saleReturnRepository.list({
      where,
      orderBy: { [query.sortBy]: query.sortOrder },
      ...toSkipTake(query),
    });
    const showCost = canSeeCost(actor);
    return {
      items: items.map((r) => toSaleReturnDto(r, showCost)),
      pagination: buildPaginationMeta(query, total),
    };
  },

  async getById(id: string, actor: AuthUser) {
    const record = await saleReturnRepository.findById(id);
    if (!record) throw AppError.notFound('Sale return');
    assertBranchAccess(actor, record.branchId);
    return toSaleReturnDto(record, canSeeCost(actor));
  },
};

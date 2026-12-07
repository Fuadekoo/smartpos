/**
 * Goods receiving (GRN) and purchase returns.
 *  - Receiving adds stock through the stock ledger at landed unit cost (with
 *    batch/expiry for tracked products), updates the product's latest cost,
 *    and increases what we owe the supplier by the received value.
 *  - Returns remove stock (expired batches may be returned to the supplier)
 *    and reduce what we owe.
 * Values use cumulative rounding so partial deliveries/returns are cent-exact.
 */
import { randomUUID } from 'node:crypto';
import type { Prisma } from '../generated/prisma/client.js';
import { branchRepository } from '../repositories/branch.repository.js';
import { purchaseRepository, type PurchaseRecord } from '../repositories/purchase.repository.js';
import type { AuthUser, RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { assertBranchAccess } from '../utils/branchAccess.js';
import { Decimal, roundMoney, roundQuantity, sum, toDecimal, ZERO } from '../utils/decimal.js';
import { toDateOnly } from '../utils/time.js';
import { withTransaction } from '../utils/transaction.js';
import type {
  PurchaseReturnInput,
  ReceivePurchaseInput,
} from '../validators/purchase.validator.js';
import { AUDIT_ACTIONS, auditService } from './audit.service.js';
import { nextDocumentNumber } from './documentNumber.service.js';
import { proportionalValue } from './purchaseCalculator.service.js';
import {
  PURCHASE_TX,
  purchaseLineValues,
  purchaseService,
  settlePurchase,
} from './purchase.service.js';
import { stockLedger } from './stockLedger.service.js';
import { supplierAccountService } from './supplierAccount.service.js';

function assertUniqueLines(ids: string[]) {
  if (new Set(ids).size !== ids.length)
    throw AppError.badRequest('Each purchase line may appear only once');
}

type LineInfo = PurchaseRecord['items'][number];

/** "120 btl (5 Crate)" — base quantity, plus packages for lines ordered in packages. */
function describeQuantity(quantity: Decimal, item: LineInfo): string {
  const base = `${quantity.toString()} ${item.product.unit.abbreviation}`;
  if (item.packagingFactor.equals(1)) return base;
  const packages = roundQuantity(quantity.dividedBy(item.packagingFactor));
  return `${base} (${packages.toString()} × ${item.packagingName ?? 'package'} of ${item.packagingFactor.toString()})`;
}

/** Receipts and returns are in base units; reject fractions of whole-unit products. */
function assertWholeQuantity(quantity: Decimal, item: LineInfo) {
  if (!item.product.unit.allowDecimal && !quantity.isInteger()) {
    throw AppError.unprocessable(
      'WHOLE_QUANTITY_REQUIRED',
      `${item.product.name} is counted in whole units only (got ${quantity.toString()})`,
    );
  }
}

export const goodsReceiptService = {
  async receive(
    id: string,
    input: ReceivePurchaseInput,
    idempotencyKey: string | null,
    actor: AuthUser,
    ctx: RequestContext,
  ) {
    if (idempotencyKey) {
      const existing = await purchaseRepository.findGoodsReceiptByKey(idempotencyKey);
      if (existing) {
        if (existing.purchaseId !== id)
          throw AppError.conflict('This Idempotency-Key was used for another purchase');
        return { purchase: await purchaseService.getById(id, actor), replayed: true };
      }
    }
    assertUniqueLines(input.items.map((i) => i.purchaseItemId));

    await withTransaction(async (tx) => {
      const locked = await purchaseRepository.lock(tx, id);
      if (!locked) throw AppError.notFound('Purchase');
      assertBranchAccess(actor, locked.branchId);
      if (!['ORDERED', 'PARTIALLY_RECEIVED'].includes(locked.status)) {
        throw AppError.unprocessable(
          'INVALID_PURCHASE_STATUS',
          locked.status === 'DRAFT'
            ? 'Approve the purchase before receiving goods'
            : `Purchase is ${locked.status}`,
        );
      }
      const purchase = (await purchaseRepository.findById(id, tx))!;
      const values = purchaseLineValues(purchase, purchase.items);
      const itemById = new Map(purchase.items.map((i) => [i.id, i]));

      const lines = input.items.map((line) => {
        const item = itemById.get(line.purchaseItemId);
        if (!item)
          throw AppError.unprocessable(
            'INVALID_PURCHASE_ITEM',
            'Item is not part of this purchase',
          );
        const quantity = toDecimal(line.quantity);
        assertWholeQuantity(quantity, item);
        const outstanding = item.quantityOrdered.minus(item.quantityReceived);
        if (quantity.greaterThan(outstanding)) {
          throw AppError.unprocessable(
            'OVER_RECEIPT',
            `Cannot receive ${describeQuantity(quantity, item)} of ${item.product.name}: only ${describeQuantity(outstanding, item)} still to be delivered`,
            {
              purchaseItemId: item.id,
              ordered: item.quantityOrdered.toString(),
              alreadyReceived: item.quantityReceived.toString(),
              requested: quantity.toString(),
            },
          );
        }
        const calc = values.get(item.id)!;
        return {
          line,
          item,
          quantity,
          landedUnitCost: calc.landedUnitCost,
          value: proportionalValue(
            calc.payable,
            item.quantityOrdered,
            item.quantityReceived,
            quantity,
          ),
        };
      });

      const branch = (await branchRepository.findBasic(purchase.branchId, tx))!;
      const receiptNumber = await nextDocumentNumber(tx, 'GOODS_RECEIPT', branch.code);
      const receiptId = randomUUID();
      const totalValue = sum(lines.map((l) => l.value));
      await purchaseRepository.createGoodsReceipt(
        {
          id: receiptId,
          receiptNumber,
          purchaseId: id,
          branchId: purchase.branchId,
          receivedById: actor.id,
          deliveryNote: input.deliveryNote ?? null,
          note: input.note ?? null,
          totalCost: totalValue,
          ...(idempotencyKey ? { idempotencyKey } : {}),
        },
        tx,
      );

      const results = await stockLedger.apply(
        tx,
        lines.map((l) => ({
          direction: 'IN' as const,
          branchId: purchase.branchId,
          productId: l.item.productId,
          quantity: l.quantity,
          unitCost: l.landedUnitCost,
          type: 'PURCHASE_RECEIPT' as const,
          referenceType: 'GOODS_RECEIPT' as const,
          referenceId: receiptId,
          referenceNo: receiptNumber,
          note: `${purchase.purchaseNumber} from ${purchase.supplier.name}`,
          performedById: actor.id,
          ...(l.item.product.trackBatches
            ? {
                batch: {
                  ...(l.line.batchNumber ? { batchNumber: l.line.batchNumber } : {}),
                  ...(l.line.lotNumber !== undefined ? { lotNumber: l.line.lotNumber } : {}),
                  ...(l.line.expiryDate ? { expiryDate: l.line.expiryDate } : {}),
                  ...(l.line.manufactureDate ? { manufactureDate: l.line.manufactureDate } : {}),
                },
              }
            : {}),
        })),
      );

      await purchaseRepository.createGoodsReceiptItems(
        lines.map((l, i) => ({
          goodsReceiptId: receiptId,
          purchaseItemId: l.item.id,
          productId: l.item.productId,
          stockBatchId: results[i]!.allocations[0]?.batchId ?? null,
          quantity: l.quantity,
          unitCost: l.landedUnitCost,
          batchNumber: results[i]!.allocations[0]?.batchNumber ?? null,
          expiryDate: l.line.expiryDate ? toDateOnly(l.line.expiryDate) : null,
          manufactureDate: l.line.manufactureDate ? toDateOnly(l.line.manufactureDate) : null,
        })),
        tx,
      );

      for (const l of lines) {
        await purchaseRepository.updateItem(
          l.item.id,
          { quantityReceived: l.item.quantityReceived.plus(l.quantity) },
          tx,
        );
        // Latest landed cost becomes the product's reference purchase price.
        await tx.product.update({
          where: { id: l.item.productId },
          data: { purchasePrice: l.landedUnitCost },
        });
      }

      const received = new Map(lines.map((l) => [l.item.id, l.quantity]));
      const fullyReceived = purchase.items.every((i) =>
        i.quantityReceived.plus(received.get(i.id) ?? ZERO).greaterThanOrEqualTo(i.quantityOrdered),
      );
      await purchaseRepository.update(
        id,
        {
          status: fullyReceived ? 'RECEIVED' : 'PARTIALLY_RECEIVED',
          receivedTotal: purchase.receivedTotal.plus(totalValue),
          ...(fullyReceived ? { receivedAt: new Date() } : {}),
          ...(input.supplierInvoiceNumber
            ? { supplierInvoiceNumber: input.supplierInvoiceNumber }
            : {}),
          ...(input.supplierInvoiceDate
            ? { supplierInvoiceDate: toDateOnly(input.supplierInvoiceDate) }
            : {}),
        },
        tx,
      );

      if (totalValue.greaterThan(0)) {
        await supplierAccountService.increasePayable(tx, purchase.supplierId, totalValue, {
          entryType: 'PURCHASE',
          referenceType: 'GOODS_RECEIPT',
          referenceId: receiptId,
          referenceNo: receiptNumber,
          description: `Goods received on ${purchase.purchaseNumber}`,
        });
      }
      await settlePurchase(tx, id);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.PURCHASE_RECEIVED,
        entityType: 'Purchase',
        entityId: id,
        branchId: purchase.branchId,
        metadata: {
          receiptNumber,
          value: totalValue.toFixed(2),
          lines: lines.length,
          fullyReceived,
        },
      });
    }, PURCHASE_TX);

    return { purchase: await purchaseService.getById(id, actor), replayed: false };
  },

  async returnGoods(id: string, input: PurchaseReturnInput, actor: AuthUser, ctx: RequestContext) {
    assertUniqueLines(input.items.map((i) => i.purchaseItemId));
    await withTransaction(async (tx) => {
      const locked = await purchaseRepository.lock(tx, id);
      if (!locked) throw AppError.notFound('Purchase');
      assertBranchAccess(actor, locked.branchId);
      if (!['PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED'].includes(locked.status)) {
        throw AppError.unprocessable(
          'INVALID_PURCHASE_STATUS',
          'Only received goods can be returned',
        );
      }
      const purchase = (await purchaseRepository.findById(id, tx))!;
      const values = purchaseLineValues(purchase, purchase.items);
      const itemById = new Map(purchase.items.map((i) => [i.id, i]));

      const lines = input.items.map((line) => {
        const item = itemById.get(line.purchaseItemId);
        if (!item)
          throw AppError.unprocessable(
            'INVALID_PURCHASE_ITEM',
            'Item is not part of this purchase',
          );
        const quantity = toDecimal(line.quantity);
        assertWholeQuantity(quantity, item);
        const returnable = item.quantityReceived.minus(item.quantityReturned);
        if (quantity.greaterThan(returnable)) {
          throw AppError.unprocessable(
            'INVALID_RETURN_QUANTITY',
            `Cannot return ${describeQuantity(quantity, item)} of ${item.product.name}: only ${describeQuantity(returnable, item)} can be returned`,
            {
              purchaseItemId: item.id,
              received: item.quantityReceived.toString(),
              alreadyReturned: item.quantityReturned.toString(),
              requested: quantity.toString(),
            },
          );
        }
        const calc = values.get(item.id)!;
        return {
          line,
          item,
          quantity,
          value: proportionalValue(
            calc.payable,
            item.quantityOrdered,
            item.quantityReturned,
            quantity,
          ),
          tax: proportionalValue(
            calc.taxAmount,
            item.quantityOrdered,
            item.quantityReturned,
            quantity,
          ),
        };
      });

      const branch = (await branchRepository.findBasic(purchase.branchId, tx))!;
      const returnNumber = await nextDocumentNumber(tx, 'PURCHASE_RETURN', branch.code);
      const totalAmount = sum(lines.map((l) => l.value));
      const taxTotal = sum(lines.map((l) => l.tax));
      const created = await purchaseRepository.createReturn(
        {
          returnNumber,
          purchaseId: id,
          supplierId: purchase.supplierId,
          branchId: purchase.branchId,
          reason: input.reason,
          subtotal: totalAmount.minus(taxTotal),
          taxTotal,
          totalAmount,
          createdById: actor.id,
        },
        tx,
      );

      const results = await stockLedger.apply(
        tx,
        lines.map((l) => ({
          direction: 'OUT' as const,
          branchId: purchase.branchId,
          productId: l.item.productId,
          quantity: l.quantity,
          batchId: l.line.batchId ?? null,
          allowExpired: true,
          type: 'PURCHASE_RETURN' as const,
          referenceType: 'PURCHASE_RETURN' as const,
          referenceId: created.id,
          referenceNo: returnNumber,
          note: input.reason,
          performedById: actor.id,
        })),
      );

      // One return row per batch allocation; money split exactly across them.
      const rows: Prisma.PurchaseReturnItemCreateManyInput[] = [];
      lines.forEach((l, i) => {
        const allocations = results[i]!.allocations;
        let valueLeft = l.value;
        let taxLeft = l.tax;
        allocations.forEach((a, index) => {
          const last = index === allocations.length - 1;
          const share = (amount: Decimal) =>
            last ? amount : roundMoney(amount.times(a.quantity).dividedBy(l.quantity));
          const lineTotal = last ? valueLeft : share(l.value);
          const taxAmount = last ? taxLeft : share(l.tax);
          valueLeft = valueLeft.minus(lineTotal);
          taxLeft = taxLeft.minus(taxAmount);
          rows.push({
            purchaseReturnId: created.id,
            purchaseItemId: l.item.id,
            productId: l.item.productId,
            batchId: a.batchId,
            quantity: a.quantity,
            unitCost: a.unitCost,
            taxAmount,
            lineTotal,
          });
        });
      });
      await purchaseRepository.createReturnItems(rows, tx);

      for (const l of lines) {
        await purchaseRepository.updateItem(
          l.item.id,
          { quantityReturned: l.item.quantityReturned.plus(l.quantity) },
          tx,
        );
      }
      await purchaseRepository.update(
        id,
        { returnedTotal: purchase.returnedTotal.plus(totalAmount) },
        tx,
      );
      if (totalAmount.greaterThan(0)) {
        await supplierAccountService.decreasePayable(tx, purchase.supplierId, totalAmount, {
          entryType: 'PURCHASE_RETURN',
          referenceType: 'PURCHASE_RETURN',
          referenceId: created.id,
          referenceNo: returnNumber,
          description: `Goods returned on ${purchase.purchaseNumber}: ${input.reason}`,
        });
      }
      await settlePurchase(tx, id);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.PURCHASE_RETURNED,
        entityType: 'Purchase',
        entityId: id,
        branchId: purchase.branchId,
        metadata: { returnNumber, value: totalAmount.toFixed(2), reason: input.reason },
      });
    }, PURCHASE_TX);
    return purchaseService.getById(id, actor);
  },
};

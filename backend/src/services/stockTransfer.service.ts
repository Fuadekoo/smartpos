import type { TxClient } from '../config/database.js';
import { Prisma } from '../generated/prisma/client.js';
import { branchRepository } from '../repositories/branch.repository.js';
import {
  stockTransferRepository,
  type TransferRecord,
} from '../repositories/stockTransfer.repository.js';
import type { AuthUser, RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { assertBranchAccess } from '../utils/branchAccess.js';
import {
  formatCost,
  formatMoney,
  formatQuantity,
  roundMoney,
  sum,
  toDecimal,
} from '../utils/decimal.js';
import { buildPaginationMeta, toSkipTake } from '../utils/pagination.js';
import { formatDateOnly } from '../utils/time.js';
import { withTransaction } from '../utils/transaction.js';
import type {
  CreateTransferInput,
  ListTransfersQuery,
  ReceiveTransferInput,
} from '../validators/inventory.validator.js';
import { AUDIT_ACTIONS, auditService } from './audit.service.js';
import { nextDocumentNumber } from './documentNumber.service.js';
import { canSeeCost } from './product.service.js';
import { stockLedger } from './stockLedger.service.js';

const STOCK_TX = {
  isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
  timeoutMs: 30_000,
};

const name = (u: { id: string; firstName: string; lastName: string } | null) =>
  u ? { id: u.id, name: `${u.firstName} ${u.lastName}` } : null;

export function toTransferDto(t: TransferRecord, showCost: boolean) {
  return {
    id: t.id,
    transferNumber: t.transferNumber,
    status: t.status,
    fromBranch: t.fromBranch,
    toBranch: t.toBranch,
    note: t.note,
    createdBy: name(t.createdBy)!,
    receivedBy: name(t.receivedBy),
    dispatchedAt: t.dispatchedAt,
    receivedAt: t.receivedAt,
    cancelledAt: t.cancelledAt,
    createdAt: t.createdAt,
    totalValue: showCost
      ? formatMoney(sum(t.items.map((i) => roundMoney(i.quantity.times(i.unitCost)))))
      : null,
    items: t.items.map((i) => ({
      id: i.id,
      product: i.product,
      batch: i.batch
        ? {
            id: i.batch.id,
            batchNumber: i.batch.batchNumber,
            expiryDate: formatDateOnly(i.batch.expiryDate),
          }
        : null,
      quantity: formatQuantity(i.quantity),
      quantityReceived: formatQuantity(i.quantityReceived),
      shortage: formatQuantity(t.status === 'RECEIVED' ? i.quantity.minus(i.quantityReceived) : 0),
      unitCost: showCost ? formatCost(i.unitCost) : null,
    })),
  };
}

async function loadForUpdate(
  tx: TxClient,
  id: string,
  expected: string[],
): Promise<TransferRecord> {
  const locked = await stockTransferRepository.lock(id, tx);
  if (!locked) throw AppError.notFound('Stock transfer');
  if (!expected.includes(locked.status)) {
    throw AppError.unprocessable(
      'INVALID_TRANSFER_STATUS',
      `Transfer is ${locked.status}; expected ${expected.join(' or ')}`,
    );
  }
  return (await stockTransferRepository.findById(id, tx))!;
}

/** Removes stock from the source branch and records what (batch, cost) left. */
async function dispatchInTx(
  tx: TxClient,
  transfer: TransferRecord,
  actor: AuthUser,
  ctx: RequestContext,
) {
  assertBranchAccess(actor, transfer.fromBranchId);
  const results = await stockLedger.apply(
    tx,
    transfer.items.map((item) => ({
      direction: 'OUT' as const,
      branchId: transfer.fromBranchId,
      productId: item.productId,
      quantity: item.quantity,
      batchId: item.batchId,
      type: 'TRANSFER_OUT' as const,
      referenceType: 'STOCK_TRANSFER' as const,
      referenceId: transfer.id,
      referenceNo: transfer.transferNumber,
      note: `Transfer to ${transfer.toBranch.code}`,
      performedById: actor.id,
    })),
  );
  // Replace the requested lines with what was actually allocated (one line per batch, with cost).
  await stockTransferRepository.replaceItems(
    transfer.id,
    results.flatMap((r) =>
      r.allocations.map((a) => ({
        stockTransferId: transfer.id,
        productId: r.productId,
        batchId: a.batchId,
        quantity: a.quantity,
        unitCost: a.unitCost,
      })),
    ),
    tx,
  );
  await stockTransferRepository.update(
    transfer.id,
    { status: 'IN_TRANSIT', dispatchedAt: new Date() },
    tx,
  );
  await auditService.record(tx, ctx, {
    action: AUDIT_ACTIONS.STOCK_TRANSFER_DISPATCHED,
    entityType: 'StockTransfer',
    entityId: transfer.id,
    branchId: transfer.fromBranchId,
    metadata: { transferNumber: transfer.transferNumber, lines: results.length },
  });
}

async function assertBranchUsable(id: string, label: string) {
  const branch = await branchRepository.findBasic(id);
  if (!branch) throw AppError.unprocessable('INVALID_BRANCH', `${label} branch does not exist`);
  if (!branch.isActive)
    throw AppError.unprocessable('BRANCH_INACTIVE', `${label} branch is inactive`);
  return branch;
}

export const stockTransferService = {
  async create(input: CreateTransferInput, actor: AuthUser, ctx: RequestContext) {
    assertBranchAccess(actor, input.fromBranchId);
    const from = await assertBranchUsable(input.fromBranchId, 'Source');
    await assertBranchUsable(input.toBranchId, 'Destination');

    const id = await withTransaction(async (tx) => {
      const transferNumber = await nextDocumentNumber(tx, 'STOCK_TRANSFER', from.code);
      const created = await stockTransferRepository.create(
        {
          transferNumber,
          fromBranchId: input.fromBranchId,
          toBranchId: input.toBranchId,
          note: input.note ?? null,
          createdById: actor.id,
          items: {
            create: input.items.map((i) => ({
              productId: i.productId,
              quantity: i.quantity,
              batchId: i.batchId ?? null,
              unitCost: 0,
            })),
          },
        },
        tx,
      );
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.STOCK_TRANSFER_CREATED,
        entityType: 'StockTransfer',
        entityId: created.id,
        branchId: input.fromBranchId,
        metadata: { transferNumber, toBranchId: input.toBranchId, lines: input.items.length },
      });
      if (input.dispatch) {
        const transfer = (await stockTransferRepository.findById(created.id, tx))!;
        await dispatchInTx(tx, transfer, actor, ctx);
      }
      return created.id;
    }, STOCK_TX);
    return toTransferDto((await stockTransferRepository.findById(id))!, canSeeCost(actor));
  },

  async dispatch(id: string, actor: AuthUser, ctx: RequestContext) {
    await withTransaction(async (tx) => {
      const transfer = await loadForUpdate(tx, id, ['DRAFT']);
      await dispatchInTx(tx, transfer, actor, ctx);
    }, STOCK_TX);
    return toTransferDto((await stockTransferRepository.findById(id))!, canSeeCost(actor));
  },

  /**
   * Receives goods at the destination with the same batch number, expiry and
   * cost they left with. Short-received quantities are recorded as shortage
   * (they already left the source) and reported in the audit trail.
   */
  async receive(id: string, input: ReceiveTransferInput, actor: AuthUser, ctx: RequestContext) {
    await withTransaction(async (tx) => {
      const transfer = await loadForUpdate(tx, id, ['IN_TRANSIT']);
      assertBranchAccess(actor, transfer.toBranchId);

      const received = new Map(transfer.items.map((i) => [i.id, i.quantity]));
      if (input.items) {
        const known = new Set(transfer.items.map((i) => i.id));
        for (const line of input.items) {
          if (!known.has(line.itemId))
            throw AppError.badRequest(`Item ${line.itemId} is not part of this transfer`);
          const sent = transfer.items.find((i) => i.id === line.itemId)!.quantity;
          const qty = toDecimal(line.quantityReceived);
          if (qty.greaterThan(sent))
            throw AppError.badRequest('Received quantity cannot exceed the quantity sent');
          received.set(line.itemId, qty);
        }
      }

      const inbound = transfer.items.filter((i) => received.get(i.id)!.greaterThan(0));
      await stockLedger.apply(
        tx,
        inbound.map((item) => ({
          direction: 'IN' as const,
          branchId: transfer.toBranchId,
          productId: item.productId,
          quantity: received.get(item.id)!,
          unitCost: item.unitCost,
          type: 'TRANSFER_IN' as const,
          referenceType: 'STOCK_TRANSFER' as const,
          referenceId: transfer.id,
          referenceNo: transfer.transferNumber,
          note: `Transfer from ${transfer.fromBranch.code}`,
          performedById: actor.id,
          ...(item.batch
            ? {
                batch: {
                  batchNumber: item.batch.batchNumber,
                  lotNumber: item.batch.lotNumber,
                  expiryDate: item.batch.expiryDate,
                  manufactureDate: item.batch.manufactureDate,
                },
              }
            : {}),
        })),
      );

      for (const item of transfer.items) {
        await stockTransferRepository.setItemReceived(item.id, received.get(item.id)!, tx);
      }
      await stockTransferRepository.update(
        id,
        {
          status: 'RECEIVED',
          receivedAt: new Date(),
          receivedById: actor.id,
          ...(input.note
            ? {
                note: transfer.note
                  ? `${transfer.note}\nReceived: ${input.note}`
                  : `Received: ${input.note}`,
              }
            : {}),
        },
        tx,
      );

      const shortages = transfer.items
        .map((i) => ({
          productId: i.productId,
          shortage: i.quantity.minus(received.get(i.id)!),
          value: roundMoney(i.quantity.minus(received.get(i.id)!).times(i.unitCost)),
        }))
        .filter((s) => s.shortage.greaterThan(0));
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.STOCK_TRANSFER_RECEIVED,
        entityType: 'StockTransfer',
        entityId: id,
        branchId: transfer.toBranchId,
        metadata: {
          transferNumber: transfer.transferNumber,
          shortages: shortages.map((s) => ({
            productId: s.productId,
            quantity: s.shortage.toString(),
            value: s.value.toFixed(2),
          })),
        },
      });
    }, STOCK_TX);
    return toTransferDto((await stockTransferRepository.findById(id))!, canSeeCost(actor));
  },

  /** Cancels a draft, or a dispatched transfer by returning the goods to the source branch. */
  async cancel(id: string, reason: string, actor: AuthUser, ctx: RequestContext) {
    await withTransaction(async (tx) => {
      const transfer = await loadForUpdate(tx, id, ['DRAFT', 'IN_TRANSIT']);
      assertBranchAccess(actor, transfer.fromBranchId);
      if (transfer.status === 'IN_TRANSIT') {
        await stockLedger.apply(
          tx,
          transfer.items.map((item) => ({
            direction: 'IN' as const,
            branchId: transfer.fromBranchId,
            productId: item.productId,
            quantity: item.quantity,
            unitCost: item.unitCost,
            type: 'TRANSFER_IN' as const,
            referenceType: 'STOCK_TRANSFER' as const,
            referenceId: transfer.id,
            referenceNo: transfer.transferNumber,
            note: `Transfer cancelled: ${reason}`,
            performedById: actor.id,
            ...(item.batchId ? { batch: { batchId: item.batchId } } : {}),
          })),
        );
      }
      await stockTransferRepository.update(
        id,
        {
          status: 'CANCELLED',
          cancelledAt: new Date(),
          note: transfer.note ? `${transfer.note}\nCancelled: ${reason}` : `Cancelled: ${reason}`,
        },
        tx,
      );
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.STOCK_TRANSFER_CANCELLED,
        entityType: 'StockTransfer',
        entityId: id,
        branchId: transfer.fromBranchId,
        metadata: {
          transferNumber: transfer.transferNumber,
          reason,
          stockReturned: transfer.status === 'IN_TRANSIT',
        },
      });
    }, STOCK_TX);
    return toTransferDto((await stockTransferRepository.findById(id))!, canSeeCost(actor));
  },

  async list(query: ListTransfersQuery, actor: AuthUser) {
    const and: Prisma.StockTransferWhereInput[] = [];
    if (query.branchId) {
      assertBranchAccess(actor, query.branchId);
      if (query.direction === 'incoming') and.push({ toBranchId: query.branchId });
      else if (query.direction === 'outgoing') and.push({ fromBranchId: query.branchId });
      else and.push({ OR: [{ fromBranchId: query.branchId }, { toBranchId: query.branchId }] });
    } else if (!actor.hasAllBranchAccess) {
      const ids = [...actor.branchIds];
      and.push({ OR: [{ fromBranchId: { in: ids } }, { toBranchId: { in: ids } }] });
    }
    if (query.status) and.push({ status: query.status });
    if (query.search) and.push({ transferNumber: { contains: query.search, mode: 'insensitive' } });
    const { items, total } = await stockTransferRepository.list({
      where: and.length ? { AND: and } : {},
      orderBy: { [query.sortBy]: query.sortOrder },
      ...toSkipTake(query),
    });
    const showCost = canSeeCost(actor);
    return {
      items: items.map((t) => toTransferDto(t, showCost)),
      pagination: buildPaginationMeta(query, total),
    };
  },

  async getById(id: string, actor: AuthUser) {
    const transfer = await stockTransferRepository.findById(id);
    if (!transfer) throw AppError.notFound('Stock transfer');
    if (
      !actor.hasAllBranchAccess &&
      ![transfer.fromBranchId, transfer.toBranchId].some((b) => actor.branchIds.includes(b))
    ) {
      throw AppError.notFound('Stock transfer');
    }
    return toTransferDto(transfer, canSeeCost(actor));
  },
};

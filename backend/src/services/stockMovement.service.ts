import type { Prisma } from '../generated/prisma/client.js';
import {
  stockMovementRepository,
  type MovementRecord,
} from '../repositories/stockMovement.repository.js';
import type { AuthUser } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { assertBranchAccess, branchScope } from '../utils/branchAccess.js';
import { formatCost, formatMoney, formatQuantity } from '../utils/decimal.js';
import { buildPaginationMeta, toSkipTake } from '../utils/pagination.js';
import type { ListMovementsQuery } from '../validators/inventory.validator.js';
import { canSeeCost } from './product.service.js';

export function toMovementDto(m: MovementRecord, showCost: boolean) {
  return {
    id: m.id,
    type: m.type,
    quantityChange: formatQuantity(m.quantityChange),
    quantityBefore: formatQuantity(m.quantityBefore),
    quantityAfter: formatQuantity(m.quantityAfter),
    unitCost: showCost ? formatCost(m.unitCost) : null,
    totalCost: showCost ? formatMoney(m.totalCost) : null,
    referenceType: m.referenceType,
    referenceId: m.referenceId,
    referenceNo: m.referenceNo,
    note: m.note,
    createdAt: m.createdAt,
    product: m.product,
    branch: m.branch,
    batch: m.batch,
    performedBy: {
      id: m.performedBy.id,
      name: `${m.performedBy.firstName} ${m.performedBy.lastName}`,
    },
  };
}

/** Read-only access to the immutable stock ledger. */
export const stockMovementService = {
  async list(query: ListMovementsQuery, actor: AuthUser) {
    const where: Prisma.StockMovementWhereInput = {};
    const scope = branchScope(actor, query.branchId);
    if (scope) where.branchId = scope;
    if (query.productId) where.productId = query.productId;
    if (query.batchId) where.batchId = query.batchId;
    if (query.type) where.type = query.type;
    if (query.referenceType) where.referenceType = query.referenceType;
    if (query.referenceId) where.referenceId = query.referenceId;
    if (query.from || query.to) {
      where.createdAt = {
        ...(query.from ? { gte: query.from } : {}),
        ...(query.to ? { lte: query.to } : {}),
      };
    }
    const { items, total } = await stockMovementRepository.list({
      where,
      orderBy: [{ createdAt: query.sortOrder }, { id: query.sortOrder }],
      ...toSkipTake(query),
    });
    const showCost = canSeeCost(actor);
    return {
      items: items.map((m) => toMovementDto(m, showCost)),
      pagination: buildPaginationMeta(query, total),
    };
  },

  async getById(id: string, actor: AuthUser) {
    const movement = await stockMovementRepository.findById(id);
    if (!movement) throw AppError.notFound('Stock movement');
    assertBranchAccess(actor, movement.branchId);
    return toMovementDto(movement, canSeeCost(actor));
  },
};

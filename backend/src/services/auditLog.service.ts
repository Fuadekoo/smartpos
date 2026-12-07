/** Read access to the audit trail written by auditService. */
import type { Prisma } from '../generated/prisma/client.js';
import { auditLogRepository, type AuditLogRecord } from '../repositories/auditLog.repository.js';
import type { AuthUser } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { isFailureAction, outcomeFilter } from './audit.service.js';
import { canAccessBranch } from '../utils/branchAccess.js';
import { buildPaginationMeta, toSkipTake } from '../utils/pagination.js';
import type { ListAuditLogsQuery } from '../validators/admin.validator.js';

export function toAuditLogDto(log: AuditLogRecord) {
  return {
    id: log.id,
    action: log.action,
    entityType: log.entityType,
    entityId: log.entityId,
    user: log.user
      ? {
          id: log.user.id,
          name: `${log.user.firstName} ${log.user.lastName}`,
          email: log.user.email,
        }
      : null,
    branch: log.branch,
    oldValues: log.oldValues,
    newValues: log.newValues,
    metadata: log.metadata,
    ipAddress: log.ipAddress,
    userAgent: log.userAgent,
    requestId: log.requestId,
    createdAt: log.createdAt,
  };
}

export const auditLogService = {
  /**
   * Users limited to some branches see entries for those branches only;
   * organisation-wide entries (users, roles, settings) need all-branch access.
   */
  async list(query: ListAuditLogsQuery, actor: AuthUser) {
    const where: Prisma.AuditLogWhereInput = { ...outcomeFilter(query.outcome) };
    if (query.branchId) {
      if (!canAccessBranch(actor, query.branchId))
        throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'You do not have access to this branch');
      where.branchId = query.branchId;
    } else if (!actor.hasAllBranchAccess) {
      where.branchId = { in: [...actor.branchIds] };
    }
    if (query.userId) where.userId = query.userId;
    if (query.action) where.action = query.action;
    if (query.entityType) where.entityType = query.entityType;
    if (query.entityId) where.entityId = query.entityId;
    if (query.requestId) where.requestId = query.requestId;
    if (query.from || query.to)
      where.createdAt = {
        ...(query.from ? { gte: query.from } : {}),
        ...(query.to ? { lte: query.to } : {}),
      };
    const { items, total } = await auditLogRepository.list({
      where,
      ...toSkipTake(query),
      sortOrder: query.sortOrder,
    });
    return { items: items.map(toAuditLogDto), pagination: buildPaginationMeta(query, total) };
  },

  async getById(id: string, actor: AuthUser) {
    const log = await auditLogRepository.findById(id);
    if (!log) throw AppError.notFound('Audit log entry');
    if (!actor.hasAllBranchAccess && (!log.branchId || !actor.branchIds.includes(log.branchId))) {
      throw AppError.notFound('Audit log entry');
    }
    return toAuditLogDto(log);
  },

  async actions(outcome: 'success' | 'failure' | 'all' = 'success') {
    return (await auditLogRepository.distinctActions())
      .map((a) => a.action)
      .filter((a) => outcome === 'all' || isFailureAction(a) === (outcome === 'failure'));
  },
};

import type { Db } from '../config/database.js';
import { logger } from '../config/logger.js';
import type { Prisma } from '../generated/prisma/client.js';
import { auditLogRepository } from '../repositories/auditLog.repository.js';
import type { RequestContext } from '../types/auth.js';

export const AUDIT_ACTIONS = {
  LOGIN_SUCCESS: 'LOGIN_SUCCESS',
  LOGIN_FAILED: 'LOGIN_FAILED',
  ACCOUNT_LOCKED: 'ACCOUNT_LOCKED',
  LOGOUT: 'LOGOUT',
  LOGOUT_ALL: 'LOGOUT_ALL',
  TOKEN_REUSE_DETECTED: 'TOKEN_REUSE_DETECTED',
  PASSWORD_CHANGED: 'PASSWORD_CHANGED',
  PASSWORD_RESET_REQUESTED: 'PASSWORD_RESET_REQUESTED',
  PASSWORD_RESET_COMPLETED: 'PASSWORD_RESET_COMPLETED',
  USER_CREATED: 'USER_CREATED',
  USER_UPDATED: 'USER_UPDATED',
  USER_ACTIVATED: 'USER_ACTIVATED',
  USER_DEACTIVATED: 'USER_DEACTIVATED',
  USER_PASSWORD_RESET_BY_ADMIN: 'USER_PASSWORD_RESET_BY_ADMIN',
  ROLE_CREATED: 'ROLE_CREATED',
  ROLE_UPDATED: 'ROLE_UPDATED',
  ROLE_DELETED: 'ROLE_DELETED',
  ROLE_PERMISSIONS_UPDATED: 'ROLE_PERMISSIONS_UPDATED',
  BRANCH_CREATED: 'BRANCH_CREATED',
  BRANCH_UPDATED: 'BRANCH_UPDATED',
  BRANCH_ACTIVATED: 'BRANCH_ACTIVATED',
  BRANCH_DEACTIVATED: 'BRANCH_DEACTIVATED',
  CATALOG_CREATED: 'CATALOG_CREATED',
  CATALOG_UPDATED: 'CATALOG_UPDATED',
  CATALOG_DELETED: 'CATALOG_DELETED',
  PRODUCT_CREATED: 'PRODUCT_CREATED',
  PRODUCT_UPDATED: 'PRODUCT_UPDATED',
  PRODUCT_DELETED: 'PRODUCT_DELETED',
  PRODUCT_PRICE_CHANGED: 'PRODUCT_PRICE_CHANGED',
  PRODUCTS_IMPORTED: 'PRODUCTS_IMPORTED',
  STOCK_ADJUSTED: 'STOCK_ADJUSTED',
  STOCK_TRANSFER_CREATED: 'STOCK_TRANSFER_CREATED',
  STOCK_TRANSFER_DISPATCHED: 'STOCK_TRANSFER_DISPATCHED',
  STOCK_TRANSFER_RECEIVED: 'STOCK_TRANSFER_RECEIVED',
  STOCK_TRANSFER_CANCELLED: 'STOCK_TRANSFER_CANCELLED',
  SALE_COMPLETED: 'SALE_COMPLETED',
  SALE_CANCELLED: 'SALE_CANCELLED',
  SALE_RETURNED: 'SALE_RETURNED',
  CART_DISCARDED: 'CART_DISCARDED',
  PURCHASE_CREATED: 'PURCHASE_CREATED',
  PURCHASE_UPDATED: 'PURCHASE_UPDATED',
  PURCHASE_APPROVED: 'PURCHASE_APPROVED',
  PURCHASE_CANCELLED: 'PURCHASE_CANCELLED',
  PURCHASE_CLOSED: 'PURCHASE_CLOSED',
  PURCHASE_RECEIVED: 'PURCHASE_RECEIVED',
  PURCHASE_RETURNED: 'PURCHASE_RETURNED',
  SUPPLIER_CREATED: 'SUPPLIER_CREATED',
  SUPPLIER_UPDATED: 'SUPPLIER_UPDATED',
  SUPPLIER_DELETED: 'SUPPLIER_DELETED',
  SUPPLIER_PAYMENT_RECORDED: 'SUPPLIER_PAYMENT_RECORDED',
  CUSTOMER_CREATED: 'CUSTOMER_CREATED',
  CUSTOMER_UPDATED: 'CUSTOMER_UPDATED',
  CUSTOMER_DELETED: 'CUSTOMER_DELETED',
  CUSTOMER_PAYMENT_RECORDED: 'CUSTOMER_PAYMENT_RECORDED',
  LOYALTY_ADJUSTED: 'LOYALTY_ADJUSTED',
  EXPENSE_CREATED: 'EXPENSE_CREATED',
  EXPENSE_UPDATED: 'EXPENSE_UPDATED',
  EXPENSE_VOIDED: 'EXPENSE_VOIDED',
  CASH_REGISTER_CREATED: 'CASH_REGISTER_CREATED',
  CASH_REGISTER_UPDATED: 'CASH_REGISTER_UPDATED',
  CARD_PAYMENT_VOIDED: 'CARD_PAYMENT_VOIDED',
  CARD_PAYMENT_REFUNDED: 'CARD_PAYMENT_REFUNDED',
  CARD_PAYMENT_VERIFIED: 'CARD_PAYMENT_VERIFIED',
  TAP_TO_PHONE_KEY_ISSUED: 'TAP_TO_PHONE_KEY_ISSUED',
  DEVICE_PAIRING_CODE_CREATED: 'DEVICE_PAIRING_CODE_CREATED',
  DEVICE_PAIRED: 'DEVICE_PAIRED',
  DEVICE_UPDATED: 'DEVICE_UPDATED',
  DEVICE_UNPAIRED: 'DEVICE_UNPAIRED',
  PAYMENT_SETTINGS_UPDATED: 'PAYMENT_SETTINGS_UPDATED',
  SHIFT_OPENED: 'SHIFT_OPENED',
  SHIFT_CLOSED: 'SHIFT_CLOSED',
  CASH_MOVEMENT: 'CASH_MOVEMENT',
  SETTING_UPDATED: 'SETTING_UPDATED',
} as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS] | (string & {});

export interface AuditEntry {
  action: AuditAction;
  entityType: string;
  entityId?: string | null;
  branchId?: string | null;
  oldValues?: Prisma.InputJsonValue;
  newValues?: Prisma.InputJsonValue;
  metadata?: Prisma.InputJsonValue;
  /** Overrides ctx.userId (e.g. the user who just logged in). */
  userId?: string | null;
}

function toRow(ctx: RequestContext, entry: AuditEntry): Prisma.AuditLogUncheckedCreateInput {
  const row: Prisma.AuditLogUncheckedCreateInput = {
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId ?? null,
    branchId: entry.branchId ?? null,
    userId: entry.userId === undefined ? ctx.userId : entry.userId,
    ipAddress: ctx.ipAddress,
    userAgent: ctx.userAgent,
    requestId: ctx.requestId,
  };
  if (entry.oldValues !== undefined) row.oldValues = entry.oldValues;
  if (entry.newValues !== undefined) row.newValues = entry.newValues;
  if (entry.metadata !== undefined) row.metadata = entry.metadata;
  return row;
}

export const auditService = {
  /**
   * Writes inside the caller's transaction: if the business change rolls back,
   * so does its audit entry (and vice versa). Errors propagate.
   */
  async record(db: Db, ctx: RequestContext, entry: AuditEntry): Promise<void> {
    await auditLogRepository.create(toRow(ctx, entry), db);
  },

  /**
   * Best-effort write outside a transaction (e.g. failed logins, where there is
   * no business change to roll back). Never throws.
   */
  async recordSafely(ctx: RequestContext, entry: AuditEntry): Promise<void> {
    try {
      await auditLogRepository.create(toRow(ctx, entry));
    } catch (error) {
      logger.error('Failed to write audit log', { action: entry.action, error });
    }
  },
};

/** Security events that record a failed or blocked attempt rather than a completed action. */
export const FAILURE_ACTIONS = ['ACCOUNT_LOCKED', 'TOKEN_REUSE_DETECTED'] as const;

export const isFailureAction = (action: string): boolean =>
  action.endsWith('_FAILED') || (FAILURE_ACTIONS as readonly string[]).includes(action);

/** Prisma filter for audit entries by outcome. */
export function outcomeFilter(outcome: 'success' | 'failure' | 'all'): Prisma.AuditLogWhereInput {
  if (outcome === 'all') return {};
  const failure: Prisma.AuditLogWhereInput = {
    OR: [{ action: { endsWith: '_FAILED' } }, { action: { in: [...FAILURE_ACTIONS] } }],
  };
  return outcome === 'failure' ? failure : { NOT: failure };
}

/** Validators for administration endpoints: settings and audit logs. */
import { z } from 'zod';
import '../docs/registry.js';
import { paginationQuerySchema } from '../utils/pagination.js';
import { dateInput, uuidSchema } from './common.validator.js';

export const settingKeyParamsSchema = z.object({
  key: z.string().min(1).max(100).openapi({ example: 'sales.returnWindowDays' }),
});

export const settingBranchQuerySchema = z.object({
  branchId: uuidSchema
    .optional()
    .openapi({ description: 'Branch override (omit for the global value)' }),
});

export const updateSettingSchema = z
  .object({
    value: z
      .unknown()
      .refine((v) => v !== undefined, 'value is required')
      .openapi({
        description: "New value; validated against the setting's own rules",
        example: 14,
      }),
    branchId: uuidSchema
      .optional()
      .openapi({ description: 'Set a branch override instead of the global value' }),
  })
  .openapi('UpdateSettingRequest');

export const listAuditLogsQuerySchema = paginationQuerySchema.omit({ search: true }).extend({
  userId: uuidSchema.optional(),
  branchId: uuidSchema.optional(),
  action: z.string().trim().max(100).optional().openapi({ example: 'SALE_CANCELLED' }),
  entityType: z.string().trim().max(50).optional().openapi({ example: 'Sale' }),
  entityId: z.string().trim().max(100).optional(),
  requestId: z.string().trim().max(128).optional(),
  outcome: z
    .enum(['success', 'failure', 'all'])
    .default('success')
    .openapi({ description: 'Successful actions only (default), failed attempts only, or both' }),
  from: dateInput.optional(),
  to: dateInput.optional(),
});

export const settingResponseSchema = z
  .object({
    key: z.string(),
    description: z.string(),
    branchId: z.uuid().nullable(),
    value: z.unknown(),
    default: z.unknown(),
  })
  .openapi('Setting');

export const auditLogResponseSchema = z
  .object({
    id: z.uuid(),
    action: z.string(),
    entityType: z.string(),
    entityId: z.string().nullable(),
    user: z.object({ id: z.uuid(), name: z.string(), email: z.string() }).nullable(),
    branch: z.object({ id: z.uuid(), code: z.string() }).nullable(),
    oldValues: z.unknown(),
    newValues: z.unknown(),
    metadata: z.unknown(),
    ipAddress: z.string().nullable(),
    userAgent: z.string().nullable(),
    requestId: z.string().nullable(),
    createdAt: z.iso.datetime(),
  })
  .openapi('AuditLog');

export type ListAuditLogsQuery = z.infer<typeof listAuditLogsQuerySchema>;

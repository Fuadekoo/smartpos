import { z } from 'zod';
import '../docs/registry.js';
import { ALL_PERMISSIONS, type PermissionKey } from '../constants/permissions.js';
import { buildListQuerySchema } from '../utils/pagination.js';
import { trimmedString } from './common.validator.js';

export const permissionKeySchema = z
  .string()
  .refine((value): value is PermissionKey => ALL_PERMISSIONS.includes(value as PermissionKey), {
    message: 'Unknown permission',
  });

const roleNameSchema = z
  .string()
  .trim()
  .min(2)
  .max(50)
  .transform((value) => value.toUpperCase().replace(/[\s-]+/g, '_'))
  .pipe(z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'Role name must be letters, numbers and underscores'))
  .openapi({ example: 'SHIFT_SUPERVISOR' });

export const createRoleSchema = z
  .object({
    name: roleNameSchema,
    displayName: trimmedString(100),
    description: z.string().trim().max(255).optional(),
    permissions: z.array(permissionKeySchema).max(ALL_PERMISSIONS.length).default([]),
  })
  .openapi('CreateRoleRequest');

export const updateRoleSchema = z
  .object({
    name: roleNameSchema,
    displayName: trimmedString(100),
    description: z.string().trim().max(255).nullable(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one field to update')
  .openapi('UpdateRoleRequest');

export const setRolePermissionsSchema = z
  .object({ permissions: z.array(permissionKeySchema).max(ALL_PERMISSIONS.length) })
  .openapi('SetRolePermissionsRequest');

export const listRolesQuerySchema = buildListQuerySchema(['name', 'createdAt'], 'name');

export const roleResponseSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    displayName: z.string(),
    description: z.string().nullable(),
    isSystem: z.boolean(),
    userCount: z.number().int(),
    permissions: z.array(z.string()),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .openapi('Role');

export const permissionResponseSchema = z
  .object({
    id: z.uuid(),
    key: z.string(),
    module: z.string(),
    action: z.string(),
    description: z.string().nullable(),
  })
  .openapi('Permission');

export const listPermissionsQuerySchema = z.object({
  module: z.string().trim().max(50).optional(),
});

export type CreateRoleInput = z.infer<typeof createRoleSchema>;
export type UpdateRoleInput = z.infer<typeof updateRoleSchema>;
export type ListRolesQuery = z.infer<typeof listRolesQuerySchema>;

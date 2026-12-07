import { z } from 'zod';
import '../docs/registry.js';
import { buildListQuerySchema } from '../utils/pagination.js';
import { passwordSchema } from '../utils/password.js';
import { booleanQuery, phoneSchema, trimmedString, uuidSchema } from './common.validator.js';

const usernameSchema = z
  .string()
  .trim()
  .min(3)
  .max(50)
  .regex(
    /^[a-zA-Z0-9._-]+$/,
    'Username may contain letters, numbers, dots, dashes and underscores',
  );

export const createUserSchema = z
  .object({
    firstName: trimmedString(100),
    lastName: trimmedString(100),
    email: z
      .email()
      .max(255)
      .transform((value) => value.toLowerCase()),
    username: usernameSchema.optional(),
    phone: phoneSchema.optional(),
    password: passwordSchema.openapi({ description: 'Initial password' }),
    roleId: uuidSchema,
    hasAllBranchAccess: z.boolean().default(false),
    branchIds: z.array(uuidSchema).max(200).default([]),
    defaultBranchId: uuidSchema.optional(),
    mustChangePassword: z
      .boolean()
      .default(true)
      .openapi({ description: 'Force a password change at first login' }),
  })
  .openapi('CreateUserRequest');

export const updateUserSchema = z
  .object({
    firstName: trimmedString(100),
    lastName: trimmedString(100),
    email: z
      .email()
      .max(255)
      .transform((value) => value.toLowerCase()),
    username: usernameSchema.nullable(),
    phone: phoneSchema.nullable(),
    roleId: uuidSchema,
    hasAllBranchAccess: z.boolean(),
    branchIds: z.array(uuidSchema).max(200),
    defaultBranchId: uuidSchema.nullable(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one field to update')
  .openapi('UpdateUserRequest');

export const adminResetPasswordSchema = z
  .object({
    newPassword: passwordSchema.openapi({
      description: 'Temporary password; the user must change it at next login',
    }),
  })
  .openapi('AdminResetPasswordRequest');

export const listUsersQuerySchema = buildListQuerySchema(
  ['createdAt', 'firstName', 'lastName', 'email', 'lastLoginAt'],
  'createdAt',
).extend({
  roleId: uuidSchema.optional(),
  branchId: uuidSchema.optional(),
  isActive: booleanQuery.optional(),
});

const branchRefSchema = z.object({ id: z.uuid(), code: z.string(), name: z.string() });

export const userResponseSchema = z
  .object({
    id: z.uuid(),
    firstName: z.string(),
    lastName: z.string(),
    fullName: z.string(),
    email: z.string(),
    username: z.string().nullable(),
    phone: z.string().nullable(),
    isActive: z.boolean(),
    hasAllBranchAccess: z.boolean(),
    defaultBranchId: z.uuid().nullable(),
    mustChangePassword: z.boolean(),
    lastLoginAt: z.iso.datetime().nullable(),
    deactivatedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    role: z.object({ id: z.uuid(), name: z.string(), displayName: z.string() }),
    branches: z.array(branchRefSchema),
    isOnline: z.boolean().openapi({ description: 'Connected to real-time updates right now' }),
    lastSeenAt: z.iso.datetime().nullable(),
  })
  .openapi('User');

export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;

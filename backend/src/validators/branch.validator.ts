import { z } from 'zod';
import '../docs/registry.js';
import { buildListQuerySchema } from '../utils/pagination.js';
import {
  booleanQuery,
  codeSchema,
  optionalNullableString,
  phoneSchema,
  trimmedString,
  uuidSchema,
} from './common.validator.js';

const branchFields = {
  code: codeSchema(20).openapi({ example: 'BOLE' }),
  name: trimmedString(150),
  address: optionalNullableString(255),
  city: optionalNullableString(100),
  region: optionalNullableString(100),
  phone: phoneSchema.nullable().optional(),
  email: z.email().max(255).nullable().optional(),
  tinNumber: optionalNullableString(50),
  managerId: uuidSchema.nullable().optional(),
};

export const createBranchSchema = z.object(branchFields).openapi('CreateBranchRequest');

export const updateBranchSchema = z
  .object(branchFields)
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one field to update')
  .openapi('UpdateBranchRequest');

export const listBranchesQuerySchema = buildListQuerySchema(
  ['name', 'code', 'createdAt'],
  'name',
).extend({
  isActive: booleanQuery.optional(),
});

export const branchResponseSchema = z
  .object({
    id: z.uuid(),
    code: z.string(),
    name: z.string(),
    address: z.string().nullable(),
    city: z.string().nullable(),
    region: z.string().nullable(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    tinNumber: z.string().nullable(),
    isActive: z.boolean(),
    manager: z.object({ id: z.uuid(), fullName: z.string(), email: z.string() }).nullable(),
    userCount: z.number().int(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .openapi('Branch');

export type CreateBranchInput = z.infer<typeof createBranchSchema>;
export type UpdateBranchInput = z.infer<typeof updateBranchSchema>;
export type ListBranchesQuery = z.infer<typeof listBranchesQuerySchema>;

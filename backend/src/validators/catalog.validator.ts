/**
 * Validators for the simple catalog reference resources: brands, units and
 * tax categories.
 */
import { z } from 'zod';
import '../docs/registry.js';
import { buildListQuerySchema } from '../utils/pagination.js';
import {
  booleanQuery,
  codeSchema,
  optionalNullableString,
  rateSchema,
  trimmedString,
} from './common.validator.js';

const atLeastOne = (value: object) => Object.keys(value).length > 0;
const atLeastOneMessage = 'Provide at least one field to update';

// --- Brands -------------------------------------------------------------------
export const createBrandSchema = z
  .object({ name: trimmedString(120), description: optionalNullableString(255) })
  .openapi('CreateBrandRequest');
export const updateBrandSchema = z
  .object({
    name: trimmedString(120),
    description: optionalNullableString(255),
    isActive: z.boolean(),
  })
  .partial()
  .refine(atLeastOne, atLeastOneMessage)
  .openapi('UpdateBrandRequest');
export const listBrandsQuerySchema = buildListQuerySchema(['name', 'createdAt'], 'name').extend({
  isActive: booleanQuery.optional(),
});
export const brandResponseSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    description: z.string().nullable(),
    isActive: z.boolean(),
    productCount: z.number().int(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .openapi('Brand');

// --- Units --------------------------------------------------------------------
export const createUnitSchema = z
  .object({
    name: trimmedString(50).openapi({ example: 'Kilogram' }),
    abbreviation: z.string().trim().min(1).max(15).openapi({ example: 'kg' }),
    allowDecimal: z
      .boolean()
      .default(false)
      .openapi({ description: 'True for weighed/measured goods' }),
  })
  .openapi('CreateUnitRequest');
export const updateUnitSchema = z
  .object({
    name: trimmedString(50),
    abbreviation: z.string().trim().min(1).max(15),
    allowDecimal: z.boolean(),
    isActive: z.boolean(),
  })
  .partial()
  .refine(atLeastOne, atLeastOneMessage)
  .openapi('UpdateUnitRequest');
export const listUnitsQuerySchema = buildListQuerySchema(
  ['name', 'abbreviation', 'createdAt'],
  'name',
).extend({
  isActive: booleanQuery.optional(),
});
export const unitResponseSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    abbreviation: z.string(),
    allowDecimal: z.boolean(),
    isActive: z.boolean(),
    productCount: z.number().int(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .openapi('Unit');

// --- Tax categories -----------------------------------------------------------
export const createTaxCategorySchema = z
  .object({
    name: trimmedString(100),
    code: codeSchema(30).openapi({ example: 'VAT' }),
    rate: rateSchema.openapi({ description: 'Percentage, e.g. "15" for 15%' }),
    description: optionalNullableString(255),
    isDefault: z.boolean().default(false),
  })
  .openapi('CreateTaxCategoryRequest');
export const updateTaxCategorySchema = z
  .object({
    name: trimmedString(100),
    code: codeSchema(30),
    rate: rateSchema,
    description: optionalNullableString(255),
    isDefault: z.boolean(),
    isActive: z.boolean(),
  })
  .partial()
  .refine(atLeastOne, atLeastOneMessage)
  .openapi('UpdateTaxCategoryRequest');
export const listTaxCategoriesQuerySchema = buildListQuerySchema(
  ['name', 'code', 'rate', 'createdAt'],
  'name',
).extend({
  isActive: booleanQuery.optional(),
});
export const taxCategoryResponseSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    code: z.string(),
    rate: z.string().openapi({ example: '15' }),
    description: z.string().nullable(),
    isDefault: z.boolean(),
    isActive: z.boolean(),
    productCount: z.number().int(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .openapi('TaxCategory');

export type CreateBrandInput = z.infer<typeof createBrandSchema>;
export type UpdateBrandInput = z.infer<typeof updateBrandSchema>;
export type ListBrandsQuery = z.infer<typeof listBrandsQuerySchema>;
export type CreateUnitInput = z.infer<typeof createUnitSchema>;
export type UpdateUnitInput = z.infer<typeof updateUnitSchema>;
export type ListUnitsQuery = z.infer<typeof listUnitsQuerySchema>;
export type CreateTaxCategoryInput = z.infer<typeof createTaxCategorySchema>;
export type UpdateTaxCategoryInput = z.infer<typeof updateTaxCategorySchema>;
export type ListTaxCategoriesQuery = z.infer<typeof listTaxCategoriesQuerySchema>;

import { z } from 'zod';
import '../docs/registry.js';
import { buildListQuerySchema } from '../utils/pagination.js';
import {
  booleanQuery,
  optionalNullableString,
  trimmedString,
  uuidSchema,
} from './common.validator.js';

export const createCategorySchema = z
  .object({
    name: trimmedString(120),
    description: optionalNullableString(255),
    parentId: uuidSchema
      .nullable()
      .optional()
      .openapi({ description: 'Parent category for a subcategory' }),
    sortOrder: z.number().int().min(0).max(100_000).optional(),
  })
  .openapi('CreateCategoryRequest');

export const updateCategorySchema = z
  .object({
    name: trimmedString(120),
    description: optionalNullableString(255),
    parentId: uuidSchema.nullable(),
    sortOrder: z.number().int().min(0).max(100_000),
    isActive: z.boolean(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one field to update')
  .openapi('UpdateCategoryRequest');

export const listCategoriesQuerySchema = buildListQuerySchema(
  ['name', 'sortOrder', 'createdAt'],
  'sortOrder',
).extend({
  /** "root" lists top-level categories; a UUID lists that category's children. */
  parentId: z.union([z.literal('root'), uuidSchema]).optional(),
  isActive: booleanQuery.optional(),
});

export const categoryTreeQuerySchema = z.object({ isActive: booleanQuery.optional() });

export const categoryResponseSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    slug: z.string(),
    description: z.string().nullable(),
    parentId: z.uuid().nullable(),
    parent: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    sortOrder: z.number().int(),
    isActive: z.boolean(),
    productCount: z.number().int(),
    childCount: z.number().int(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .openapi('Category');

export interface CategoryTreeNode {
  id: string;
  name: string;
  slug: string;
  isActive: boolean;
  sortOrder: number;
  children: CategoryTreeNode[];
}

export const categoryTreeNodeSchema: z.ZodType<CategoryTreeNode> = z
  .lazy(() =>
    z.object({
      id: z.uuid(),
      name: z.string(),
      slug: z.string(),
      isActive: z.boolean(),
      sortOrder: z.number().int(),
      children: z.array(categoryTreeNodeSchema),
    }),
  )
  .openapi('CategoryTreeNode');

export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
export type ListCategoriesQuery = z.infer<typeof listCategoriesQuerySchema>;

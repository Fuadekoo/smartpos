import { z } from 'zod';
import type { PaginationMeta } from './apiResponse.js';

export const MAX_PAGE_SIZE = 100;
export const DEFAULT_PAGE_SIZE = 20;

/**
 * Reusable list-query schema: pagination, free-text search and sorting.
 * Feature modules extend it with their own filters and restrict `sortBy`
 * to a whitelist of columns via `buildListQuerySchema`.
 */
export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
  search: z.string().trim().min(1).max(100).optional(),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export function buildListQuerySchema<const T extends readonly [string, ...string[]]>(
  sortableFields: T,
  defaultSort: T[number],
) {
  return paginationQuerySchema.extend({
    sortBy: z.enum(sortableFields).default(defaultSort as never),
  });
}

export interface PaginationInput {
  page: number;
  limit: number;
}

/** Translate page/limit into ORM skip/take. */
export function toSkipTake({ page, limit }: PaginationInput): { skip: number; take: number } {
  return { skip: (page - 1) * limit, take: limit };
}

export function buildPaginationMeta(
  { page, limit }: PaginationInput,
  total: number,
): PaginationMeta {
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
  return {
    page,
    limit,
    total,
    totalPages,
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1 && totalPages > 0,
  };
}

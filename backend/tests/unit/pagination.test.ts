import { describe, expect, it } from 'vitest';
import {
  buildListQuerySchema,
  buildPaginationMeta,
  MAX_PAGE_SIZE,
  toSkipTake,
} from '../../src/utils/pagination.js';

describe('pagination utils', () => {
  it('converts page/limit to skip/take', () => {
    expect(toSkipTake({ page: 1, limit: 20 })).toEqual({ skip: 0, take: 20 });
    expect(toSkipTake({ page: 3, limit: 25 })).toEqual({ skip: 50, take: 25 });
  });

  it('builds pagination meta', () => {
    expect(buildPaginationMeta({ page: 2, limit: 10 }, 35)).toEqual({
      page: 2,
      limit: 10,
      total: 35,
      totalPages: 4,
      hasNextPage: true,
      hasPrevPage: true,
    });
    expect(buildPaginationMeta({ page: 1, limit: 10 }, 0)).toMatchObject({
      totalPages: 0,
      hasNextPage: false,
      hasPrevPage: false,
    });
  });

  it('applies defaults and coerces query strings', () => {
    const schema = buildListQuerySchema(['name', 'createdAt'], 'createdAt');
    expect(schema.parse({})).toEqual({
      page: 1,
      limit: 20,
      sortOrder: 'desc',
      sortBy: 'createdAt',
    });
    expect(
      schema.parse({ page: '2', limit: '50', sortBy: 'name', sortOrder: 'asc' }),
    ).toMatchObject({ page: 2, limit: 50, sortBy: 'name', sortOrder: 'asc' });
  });

  it('rejects unsafe sort fields and invalid page sizes', () => {
    const schema = buildListQuerySchema(['name'], 'name');
    expect(schema.safeParse({ sortBy: 'passwordHash' }).success).toBe(false);
    expect(schema.safeParse({ limit: String(MAX_PAGE_SIZE + 1) }).success).toBe(false);
    expect(schema.safeParse({ page: '0' }).success).toBe(false);
  });
});

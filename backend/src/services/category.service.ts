import { fuzzyWhere } from '../utils/fuzzySearch.js';
import type { Db } from '../config/database.js';
import type { Prisma } from '../generated/prisma/client.js';
import { categoryRepository, type CategoryRecord } from '../repositories/category.repository.js';
import type { RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import type { PaginationMeta } from '../utils/apiResponse.js';
import { buildPaginationMeta, toSkipTake } from '../utils/pagination.js';
import { slugify } from '../utils/slug.js';
import { withTransaction } from '../utils/transaction.js';
import type {
  CategoryTreeNode,
  CreateCategoryInput,
  ListCategoriesQuery,
  UpdateCategoryInput,
} from '../validators/category.validator.js';
import { AUDIT_ACTIONS, auditService } from './audit.service.js';

export interface CategoryDto {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  parentId: string | null;
  parent: { id: string; name: string } | null;
  sortOrder: number;
  isActive: boolean;
  productCount: number;
  childCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export function toCategoryDto(category: CategoryRecord): CategoryDto {
  return {
    id: category.id,
    name: category.name,
    slug: category.slug,
    description: category.description,
    parentId: category.parentId,
    parent: category.parent,
    sortOrder: category.sortOrder,
    isActive: category.isActive,
    productCount: category._count.products,
    childCount: category._count.children,
    createdAt: category.createdAt,
    updatedAt: category.updatedAt,
  };
}

async function uniqueSlug(name: string, excludeId: string | undefined, db: Db): Promise<string> {
  const base = slugify(name) || 'category';
  let candidate = base;
  for (let n = 2; await categoryRepository.slugExists(candidate, excludeId, db); n += 1) {
    candidate = `${base}-${n}`;
  }
  return candidate;
}

async function assertNameFree(
  name: string,
  parentId: string | null,
  excludeId?: string,
): Promise<void> {
  const clash = await categoryRepository.findByNameUnderParent(name, parentId);
  if (clash && clash.id !== excludeId) {
    throw AppError.conflict('A category with this name already exists at this level');
  }
}

/** Rejects moving a category under itself or one of its descendants. */
async function assertNoCycle(categoryId: string, newParentId: string): Promise<void> {
  if (categoryId === newParentId) {
    throw AppError.unprocessable('CATEGORY_CYCLE', 'A category cannot be its own parent');
  }
  const all = await categoryRepository.findAllForTree();
  const parentOf = new Map(all.map((c) => [c.id, c.parentId]));
  let cursor: string | null | undefined = newParentId;
  const seen = new Set<string>();
  while (cursor) {
    if (cursor === categoryId) {
      throw AppError.unprocessable(
        'CATEGORY_CYCLE',
        'A category cannot be moved under its own subcategory',
      );
    }
    if (seen.has(cursor)) break; // defensive: existing corrupt data
    seen.add(cursor);
    cursor = parentOf.get(cursor);
  }
}

async function assertParentExists(parentId: string): Promise<void> {
  if (!(await categoryRepository.findById(parentId))) {
    throw AppError.unprocessable('INVALID_PARENT', 'Parent category does not exist');
  }
}

export const categoryService = {
  async list(
    query: ListCategoriesQuery,
  ): Promise<{ items: CategoryDto[]; pagination: PaginationMeta }> {
    const where: Prisma.CategoryWhereInput = {};
    if (query.parentId === 'root') where.parentId = null;
    else if (query.parentId) where.parentId = query.parentId;
    if (query.isActive !== undefined) where.isActive = query.isActive;
    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        ...(await fuzzyWhere('categories', query.search)),
      ];
    }

    const { items, total } = await categoryRepository.list({
      where,
      orderBy: [{ [query.sortBy]: query.sortOrder }, { name: 'asc' }],
      ...toSkipTake(query),
    });
    return { items: items.map(toCategoryDto), pagination: buildPaginationMeta(query, total) };
  },

  /** Full nested tree for menus and category pickers. */
  async tree(filter: { isActive?: boolean | undefined }): Promise<CategoryTreeNode[]> {
    const rows = await categoryRepository.findAllForTree(
      filter.isActive === undefined ? {} : { isActive: filter.isActive },
    );
    const nodes = new Map<string, CategoryTreeNode>(
      rows.map((r) => [
        r.id,
        {
          id: r.id,
          name: r.name,
          slug: r.slug,
          isActive: r.isActive,
          sortOrder: r.sortOrder,
          children: [],
        },
      ]),
    );
    const roots: CategoryTreeNode[] = [];
    for (const row of rows) {
      const node = nodes.get(row.id)!;
      const parent = row.parentId ? nodes.get(row.parentId) : undefined;
      // Children of filtered-out parents surface at the top level instead of disappearing.
      (parent ? parent.children : roots).push(node);
    }
    return roots;
  },

  /** The category and all of its descendants (for "include subcategories" filters). */
  async descendantIds(categoryId: string): Promise<string[]> {
    const rows = await categoryRepository.findAllForTree();
    const childrenOf = new Map<string, string[]>();
    for (const row of rows) {
      if (!row.parentId) continue;
      childrenOf.set(row.parentId, [...(childrenOf.get(row.parentId) ?? []), row.id]);
    }
    const result: string[] = [];
    const stack = [categoryId];
    while (stack.length) {
      const id = stack.pop()!;
      if (result.includes(id)) continue;
      result.push(id);
      stack.push(...(childrenOf.get(id) ?? []));
    }
    return result;
  },

  async getById(id: string): Promise<CategoryDto> {
    const category = await categoryRepository.findById(id);
    if (!category) throw AppError.notFound('Category');
    return toCategoryDto(category);
  },

  async create(input: CreateCategoryInput, ctx: RequestContext): Promise<CategoryDto> {
    const parentId = input.parentId ?? null;
    if (parentId) await assertParentExists(parentId);
    await assertNameFree(input.name, parentId);

    return withTransaction(async (tx) => {
      const category = await categoryRepository.create(
        {
          name: input.name,
          slug: await uniqueSlug(input.name, undefined, tx),
          description: input.description ?? null,
          parentId,
          sortOrder: input.sortOrder ?? 0,
        },
        tx,
      );
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.CATALOG_CREATED,
        entityType: 'Category',
        entityId: category.id,
        newValues: { name: category.name, parentId },
      });
      return toCategoryDto(category);
    });
  },

  async update(id: string, input: UpdateCategoryInput, ctx: RequestContext): Promise<CategoryDto> {
    const current = await categoryRepository.findById(id);
    if (!current) throw AppError.notFound('Category');

    const parentId = input.parentId === undefined ? current.parentId : input.parentId;
    if (input.parentId) {
      await assertParentExists(input.parentId);
      await assertNoCycle(id, input.parentId);
    }
    if (input.name !== undefined || input.parentId !== undefined) {
      await assertNameFree(input.name ?? current.name, parentId, id);
    }

    return withTransaction(async (tx) => {
      const data: Prisma.CategoryUncheckedUpdateInput = {};
      if (input.name !== undefined && input.name !== current.name) {
        data.name = input.name;
        data.slug = await uniqueSlug(input.name, id, tx);
      }
      if (input.description !== undefined) data.description = input.description;
      if (input.parentId !== undefined) data.parentId = input.parentId;
      if (input.sortOrder !== undefined) data.sortOrder = input.sortOrder;
      if (input.isActive !== undefined) data.isActive = input.isActive;

      const updated = await categoryRepository.update(id, data, tx);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.CATALOG_UPDATED,
        entityType: 'Category',
        entityId: id,
        oldValues: { name: current.name, parentId: current.parentId, isActive: current.isActive },
        newValues: { name: updated.name, parentId: updated.parentId, isActive: updated.isActive },
      });
      return toCategoryDto(updated);
    });
  },

  async delete(id: string, ctx: RequestContext): Promise<void> {
    const category = await categoryRepository.findById(id);
    if (!category) throw AppError.notFound('Category');
    if (category._count.children > 0) {
      throw AppError.conflict('Category has subcategories; move or delete them first');
    }
    if ((await categoryRepository.countProductsIncludingDeleted(id)) > 0) {
      throw AppError.conflict(
        'Category has products; reassign them or deactivate the category instead',
      );
    }
    await withTransaction(async (tx) => {
      await categoryRepository.delete(id, tx);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.CATALOG_DELETED,
        entityType: 'Category',
        entityId: id,
        oldValues: { name: category.name, parentId: category.parentId },
      });
    });
  },
};

import type { Db } from '../config/database.js';
import { prisma } from '../config/database.js';
import type { Prisma } from '../generated/prisma/client.js';

export const categorySelect = {
  id: true,
  name: true,
  slug: true,
  description: true,
  parentId: true,
  sortOrder: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  parent: { select: { id: true, name: true } },
  _count: { select: { products: { where: { deletedAt: null } }, children: true } },
} satisfies Prisma.CategorySelect;

export type CategoryRecord = Prisma.CategoryGetPayload<{ select: typeof categorySelect }>;

export const categoryRepository = {
  findById(id: string, db: Db = prisma): Promise<CategoryRecord | null> {
    return db.category.findUnique({ where: { id }, select: categorySelect });
  },

  async list(
    params: {
      where: Prisma.CategoryWhereInput;
      orderBy: Prisma.CategoryOrderByWithRelationInput[];
      skip: number;
      take: number;
    },
    db: Db = prisma,
  ): Promise<{ items: CategoryRecord[]; total: number }> {
    const [items, total] = await Promise.all([
      db.category.findMany({ ...params, select: categorySelect }),
      db.category.count({ where: params.where }),
    ]);
    return { items, total };
  },

  /** Lightweight id/parent/name list of every category (the table is small). */
  findAllForTree(where: Prisma.CategoryWhereInput = {}, db: Db = prisma) {
    return db.category.findMany({
      where,
      select: { id: true, name: true, slug: true, parentId: true, isActive: true, sortOrder: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  },

  slugExists(slug: string, excludeId?: string, db: Db = prisma) {
    return db.category
      .count({ where: { slug, ...(excludeId ? { id: { not: excludeId } } : {}) } })
      .then((count) => count > 0);
  },

  findByNameUnderParent(name: string, parentId: string | null, db: Db = prisma) {
    return db.category.findFirst({
      where: { name: { equals: name, mode: 'insensitive' }, parentId },
      select: { id: true },
    });
  },

  create(data: Prisma.CategoryUncheckedCreateInput, db: Db = prisma) {
    return db.category.create({ data, select: categorySelect });
  },

  update(id: string, data: Prisma.CategoryUncheckedUpdateInput, db: Db = prisma) {
    return db.category.update({ where: { id }, data, select: categorySelect });
  },

  countProductsIncludingDeleted(id: string, db: Db = prisma) {
    return db.product.count({ where: { categoryId: id } });
  },

  delete(id: string, db: Db = prisma) {
    return db.category.delete({ where: { id }, select: { id: true } });
  },
};

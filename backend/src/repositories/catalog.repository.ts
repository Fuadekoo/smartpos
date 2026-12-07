/** Data access for brands, units and tax categories. */
import type { Db } from '../config/database.js';
import { prisma } from '../config/database.js';
import type { Prisma } from '../generated/prisma/client.js';

const activeProducts = { where: { deletedAt: null } } as const;

export const brandSelect = {
  id: true,
  name: true,
  description: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { products: activeProducts } },
} satisfies Prisma.BrandSelect;
export type BrandRecord = Prisma.BrandGetPayload<{ select: typeof brandSelect }>;

export const unitSelect = {
  id: true,
  name: true,
  abbreviation: true,
  allowDecimal: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { products: activeProducts } },
} satisfies Prisma.UnitSelect;
export type UnitRecord = Prisma.UnitGetPayload<{ select: typeof unitSelect }>;

export const taxCategorySelect = {
  id: true,
  name: true,
  code: true,
  rate: true,
  description: true,
  isDefault: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { products: activeProducts } },
} satisfies Prisma.TaxCategorySelect;
export type TaxCategoryRecord = Prisma.TaxCategoryGetPayload<{ select: typeof taxCategorySelect }>;

interface ListParams<W, O> {
  where: W;
  orderBy: O;
  skip: number;
  take: number;
}

export const brandRepository = {
  findById: (id: string, db: Db = prisma) =>
    db.brand.findUnique({ where: { id }, select: brandSelect }),
  findByName: (name: string, db: Db = prisma) =>
    db.brand.findFirst({
      where: { name: { equals: name, mode: 'insensitive' } },
      select: { id: true },
    }),
  async list(
    params: ListParams<Prisma.BrandWhereInput, Prisma.BrandOrderByWithRelationInput>,
    db: Db = prisma,
  ) {
    const [items, total] = await Promise.all([
      db.brand.findMany({ ...params, select: brandSelect }),
      db.brand.count({ where: params.where }),
    ]);
    return { items, total };
  },
  create: (data: Prisma.BrandCreateInput, db: Db = prisma) =>
    db.brand.create({ data, select: brandSelect }),
  update: (id: string, data: Prisma.BrandUpdateInput, db: Db = prisma) =>
    db.brand.update({ where: { id }, data, select: brandSelect }),
  delete: (id: string, db: Db = prisma) => db.brand.delete({ where: { id }, select: { id: true } }),
  countAllProducts: (id: string, db: Db = prisma) => db.product.count({ where: { brandId: id } }),
};

export const unitRepository = {
  findById: (id: string, db: Db = prisma) =>
    db.unit.findUnique({ where: { id }, select: unitSelect }),
  async list(
    params: ListParams<Prisma.UnitWhereInput, Prisma.UnitOrderByWithRelationInput>,
    db: Db = prisma,
  ) {
    const [items, total] = await Promise.all([
      db.unit.findMany({ ...params, select: unitSelect }),
      db.unit.count({ where: params.where }),
    ]);
    return { items, total };
  },
  create: (data: Prisma.UnitCreateInput, db: Db = prisma) =>
    db.unit.create({ data, select: unitSelect }),
  update: (id: string, data: Prisma.UnitUpdateInput, db: Db = prisma) =>
    db.unit.update({ where: { id }, data, select: unitSelect }),
  delete: (id: string, db: Db = prisma) => db.unit.delete({ where: { id }, select: { id: true } }),
  countAllProducts: (id: string, db: Db = prisma) => db.product.count({ where: { unitId: id } }),
};

export const taxCategoryRepository = {
  findById: (id: string, db: Db = prisma) =>
    db.taxCategory.findUnique({ where: { id }, select: taxCategorySelect }),
  async list(
    params: ListParams<Prisma.TaxCategoryWhereInput, Prisma.TaxCategoryOrderByWithRelationInput>,
    db: Db = prisma,
  ) {
    const [items, total] = await Promise.all([
      db.taxCategory.findMany({ ...params, select: taxCategorySelect }),
      db.taxCategory.count({ where: params.where }),
    ]);
    return { items, total };
  },
  findDefault: (db: Db = prisma) =>
    db.taxCategory.findFirst({ where: { isDefault: true, isActive: true }, select: { id: true } }),
  clearDefault: (exceptId: string | null, db: Db) =>
    db.taxCategory.updateMany({
      where: { isDefault: true, ...(exceptId ? { id: { not: exceptId } } : {}) },
      data: { isDefault: false },
    }),
  create: (data: Prisma.TaxCategoryCreateInput, db: Db = prisma) =>
    db.taxCategory.create({ data, select: taxCategorySelect }),
  update: (id: string, data: Prisma.TaxCategoryUpdateInput, db: Db = prisma) =>
    db.taxCategory.update({ where: { id }, data, select: taxCategorySelect }),
  delete: (id: string, db: Db = prisma) =>
    db.taxCategory.delete({ where: { id }, select: { id: true } }),
  countAllProducts: (id: string, db: Db = prisma) =>
    db.product.count({ where: { taxCategoryId: id } }),
};

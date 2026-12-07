import { fuzzyWhere } from '../utils/fuzzySearch.js';
/** Business rules for brands, units and tax categories. */
import type { Prisma } from '../generated/prisma/client.js';
import {
  brandRepository,
  taxCategoryRepository,
  unitRepository,
  type BrandRecord,
  type TaxCategoryRecord,
  type UnitRecord,
} from '../repositories/catalog.repository.js';
import type { RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { formatQuantity } from '../utils/decimal.js';
import { buildPaginationMeta, toSkipTake } from '../utils/pagination.js';
import { withTransaction } from '../utils/transaction.js';
import type {
  CreateBrandInput,
  CreateTaxCategoryInput,
  CreateUnitInput,
  ListBrandsQuery,
  ListTaxCategoriesQuery,
  ListUnitsQuery,
  UpdateBrandInput,
  UpdateTaxCategoryInput,
  UpdateUnitInput,
} from '../validators/catalog.validator.js';
import { AUDIT_ACTIONS, auditService } from './audit.service.js';

/** Copies only the keys present in `input` (PATCH semantics). */
function definedOnly<T extends object>(input: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };
}

function inUseConflict(entity: string) {
  return AppError.conflict(`${entity} is used by products; deactivate it instead of deleting`);
}

// --- Brands -------------------------------------------------------------------
export const toBrandDto = (b: BrandRecord) => ({
  id: b.id,
  name: b.name,
  description: b.description,
  isActive: b.isActive,
  productCount: b._count.products,
  createdAt: b.createdAt,
  updatedAt: b.updatedAt,
});

export const brandService = {
  async list(query: ListBrandsQuery) {
    const where: Prisma.BrandWhereInput = {};
    if (query.isActive !== undefined) where.isActive = query.isActive;
    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        ...(await fuzzyWhere('brands', query.search)),
      ];
    }
    const { items, total } = await brandRepository.list({
      where,
      orderBy: { [query.sortBy]: query.sortOrder },
      ...toSkipTake(query),
    });
    return { items: items.map(toBrandDto), pagination: buildPaginationMeta(query, total) };
  },

  async getById(id: string) {
    const brand = await brandRepository.findById(id);
    if (!brand) throw AppError.notFound('Brand');
    return toBrandDto(brand);
  },

  async create(input: CreateBrandInput, ctx: RequestContext) {
    return withTransaction(async (tx) => {
      const brand = await brandRepository.create(
        { name: input.name, description: input.description ?? null },
        tx,
      );
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.CATALOG_CREATED,
        entityType: 'Brand',
        entityId: brand.id,
        newValues: { name: brand.name },
      });
      return toBrandDto(brand);
    });
  },

  async update(id: string, input: UpdateBrandInput, ctx: RequestContext) {
    const before = await brandRepository.findById(id);
    if (!before) throw AppError.notFound('Brand');
    return withTransaction(async (tx) => {
      const brand = await brandRepository.update(id, definedOnly(input), tx);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.CATALOG_UPDATED,
        entityType: 'Brand',
        entityId: id,
        oldValues: { name: before.name, isActive: before.isActive },
        newValues: { name: brand.name, isActive: brand.isActive },
      });
      return toBrandDto(brand);
    });
  },

  async delete(id: string, ctx: RequestContext) {
    const brand = await brandRepository.findById(id);
    if (!brand) throw AppError.notFound('Brand');
    if ((await brandRepository.countAllProducts(id)) > 0) throw inUseConflict('Brand');
    await withTransaction(async (tx) => {
      await brandRepository.delete(id, tx);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.CATALOG_DELETED,
        entityType: 'Brand',
        entityId: id,
        oldValues: { name: brand.name },
      });
    });
  },
};

// --- Units --------------------------------------------------------------------
export const toUnitDto = (u: UnitRecord) => ({
  id: u.id,
  name: u.name,
  abbreviation: u.abbreviation,
  allowDecimal: u.allowDecimal,
  isActive: u.isActive,
  productCount: u._count.products,
  createdAt: u.createdAt,
  updatedAt: u.updatedAt,
});

export const unitService = {
  async list(query: ListUnitsQuery) {
    const where: Prisma.UnitWhereInput = {};
    if (query.isActive !== undefined) where.isActive = query.isActive;
    if (query.search) {
      where.OR = [
        ...(await fuzzyWhere('units', query.search)),
        { name: { contains: query.search, mode: 'insensitive' } },
        { abbreviation: { contains: query.search, mode: 'insensitive' } },
      ];
    }
    const { items, total } = await unitRepository.list({
      where,
      orderBy: { [query.sortBy]: query.sortOrder },
      ...toSkipTake(query),
    });
    return { items: items.map(toUnitDto), pagination: buildPaginationMeta(query, total) };
  },

  async getById(id: string) {
    const unit = await unitRepository.findById(id);
    if (!unit) throw AppError.notFound('Unit');
    return toUnitDto(unit);
  },

  async create(input: CreateUnitInput, ctx: RequestContext) {
    return withTransaction(async (tx) => {
      const unit = await unitRepository.create(input, tx);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.CATALOG_CREATED,
        entityType: 'Unit',
        entityId: unit.id,
        newValues: {
          name: unit.name,
          abbreviation: unit.abbreviation,
          allowDecimal: unit.allowDecimal,
        },
      });
      return toUnitDto(unit);
    });
  },

  async update(id: string, input: UpdateUnitInput, ctx: RequestContext) {
    const before = await unitRepository.findById(id);
    if (!before) throw AppError.notFound('Unit');
    // Switching to whole numbers would invalidate fractional quantities already recorded.
    if (
      before.allowDecimal &&
      input.allowDecimal === false &&
      (await unitRepository.countAllProducts(id)) > 0
    ) {
      throw AppError.unprocessable(
        'UNIT_IN_USE',
        'Cannot disable decimal quantities for a unit that products already use',
      );
    }
    return withTransaction(async (tx) => {
      const unit = await unitRepository.update(id, definedOnly(input), tx);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.CATALOG_UPDATED,
        entityType: 'Unit',
        entityId: id,
        oldValues: {
          name: before.name,
          abbreviation: before.abbreviation,
          allowDecimal: before.allowDecimal,
        },
        newValues: {
          name: unit.name,
          abbreviation: unit.abbreviation,
          allowDecimal: unit.allowDecimal,
        },
      });
      return toUnitDto(unit);
    });
  },

  async delete(id: string, ctx: RequestContext) {
    const unit = await unitRepository.findById(id);
    if (!unit) throw AppError.notFound('Unit');
    if ((await unitRepository.countAllProducts(id)) > 0) throw inUseConflict('Unit');
    await withTransaction(async (tx) => {
      await unitRepository.delete(id, tx);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.CATALOG_DELETED,
        entityType: 'Unit',
        entityId: id,
        oldValues: { name: unit.name },
      });
    });
  },
};

// --- Tax categories -----------------------------------------------------------
export const toTaxCategoryDto = (t: TaxCategoryRecord) => ({
  id: t.id,
  name: t.name,
  code: t.code,
  rate: formatQuantity(t.rate),
  description: t.description,
  isDefault: t.isDefault,
  isActive: t.isActive,
  productCount: t._count.products,
  createdAt: t.createdAt,
  updatedAt: t.updatedAt,
});

export const taxCategoryService = {
  async list(query: ListTaxCategoriesQuery) {
    const where: Prisma.TaxCategoryWhereInput = {};
    if (query.isActive !== undefined) where.isActive = query.isActive;
    if (query.search) {
      where.OR = [
        ...(await fuzzyWhere('tax_categories', query.search)),
        { name: { contains: query.search, mode: 'insensitive' } },
        { code: { contains: query.search, mode: 'insensitive' } },
      ];
    }
    const { items, total } = await taxCategoryRepository.list({
      where,
      orderBy: { [query.sortBy]: query.sortOrder },
      ...toSkipTake(query),
    });
    return { items: items.map(toTaxCategoryDto), pagination: buildPaginationMeta(query, total) };
  },

  async getById(id: string) {
    const tax = await taxCategoryRepository.findById(id);
    if (!tax) throw AppError.notFound('Tax category');
    return toTaxCategoryDto(tax);
  },

  async create(input: CreateTaxCategoryInput, ctx: RequestContext) {
    return withTransaction(async (tx) => {
      if (input.isDefault) await taxCategoryRepository.clearDefault(null, tx);
      const tax = await taxCategoryRepository.create(
        {
          name: input.name,
          code: input.code,
          rate: input.rate,
          description: input.description ?? null,
          isDefault: input.isDefault,
        },
        tx,
      );
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.CATALOG_CREATED,
        entityType: 'TaxCategory',
        entityId: tax.id,
        newValues: { code: tax.code, rate: tax.rate.toString(), isDefault: tax.isDefault },
      });
      return toTaxCategoryDto(tax);
    });
  },

  /**
   * Rate changes apply to future sales only: every sale line stores a snapshot
   * of the tax rate used, so historical totals never change.
   */
  async update(id: string, input: UpdateTaxCategoryInput, ctx: RequestContext) {
    const before = await taxCategoryRepository.findById(id);
    if (!before) throw AppError.notFound('Tax category');
    if (input.isDefault && input.isActive === false) {
      throw AppError.badRequest('An inactive tax category cannot be the default');
    }
    return withTransaction(async (tx) => {
      const data: Prisma.TaxCategoryUpdateInput = definedOnly(input);
      if (input.isDefault) await taxCategoryRepository.clearDefault(id, tx);
      if (input.isActive === false) data.isDefault = false;
      const tax = await taxCategoryRepository.update(id, data, tx);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.CATALOG_UPDATED,
        entityType: 'TaxCategory',
        entityId: id,
        oldValues: {
          code: before.code,
          rate: before.rate.toString(),
          isDefault: before.isDefault,
          isActive: before.isActive,
        },
        newValues: {
          code: tax.code,
          rate: tax.rate.toString(),
          isDefault: tax.isDefault,
          isActive: tax.isActive,
        },
      });
      return toTaxCategoryDto(tax);
    });
  },

  async delete(id: string, ctx: RequestContext) {
    const tax = await taxCategoryRepository.findById(id);
    if (!tax) throw AppError.notFound('Tax category');
    if ((await taxCategoryRepository.countAllProducts(id)) > 0) throw inUseConflict('Tax category');
    await withTransaction(async (tx) => {
      await taxCategoryRepository.delete(id, tx);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.CATALOG_DELETED,
        entityType: 'TaxCategory',
        entityId: id,
        oldValues: { code: tax.code, rate: tax.rate.toString() },
      });
    });
  },
};

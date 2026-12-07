import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { DbClient } from '../../src/config/database.js';
import { UPLOADS_DIR } from '../../src/services/upload.service.js';
import { buildInternalEan13 } from '../../src/utils/barcode.js';
import { slugify } from '../../src/utils/slug.js';

/**
 * Sample catalog for development/demo. Brand names are fictional.
 * Idempotent: products are upserted by SKU.
 */

const CATEGORY_TREE: Record<string, string[]> = {
  Beverages: ['Soft Drinks', 'Water', 'Juice', 'Coffee & Tea'],
  Dairy: ['Milk', 'Yogurt', 'Butter & Cheese'],
  Bakery: ['Bread'],
  Staples: ['Grains & Flour', 'Cooking Oil', 'Sugar & Salt', 'Pasta'],
  Household: ['Cleaning', 'Paper Products'],
  'Personal Care': ['Soap & Body', 'Oral Care'],
};

const BRANDS = [
  'FreshCo',
  'Sunrise Dairy',
  'Golden Grain',
  'Highland Springs',
  'CleanHome',
  'Pure Care',
];

interface SampleProduct {
  sku: string;
  name: string;
  category: [string, string];
  brand?: string;
  unit: string; // abbreviation
  cost: string;
  price: string;
  wholesale?: [string, string]; // price, min qty
  minStock: string;
  expiry?: boolean;
  tax?: 'VAT' | 'EXEMPT';
}

const PRODUCTS: SampleProduct[] = [
  {
    sku: 'BEV-COLA-500',
    name: 'Cola 500ml',
    category: ['Beverages', 'Soft Drinks'],
    brand: 'FreshCo',
    unit: 'btl',
    cost: '1.2000',
    price: '1.99',
    wholesale: ['1.75', '24'],
    minStock: '48',
  },
  {
    sku: 'BEV-ORNG-500',
    name: 'Orange Soda 500ml',
    category: ['Beverages', 'Soft Drinks'],
    brand: 'FreshCo',
    unit: 'btl',
    cost: '1.2000',
    price: '1.99',
    minStock: '24',
  },
  {
    sku: 'BEV-WATR-1L',
    name: 'Mineral Water 1L',
    category: ['Beverages', 'Water'],
    brand: 'Highland Springs',
    unit: 'btl',
    cost: '0.7000',
    price: '1.29',
    wholesale: ['1.09', '12'],
    minStock: '60',
  },
  {
    sku: 'BEV-WATR-2L',
    name: 'Mineral Water 2L',
    category: ['Beverages', 'Water'],
    brand: 'Highland Springs',
    unit: 'btl',
    cost: '1.1000',
    price: '1.99',
    minStock: '30',
  },
  {
    sku: 'BEV-MANG-1L',
    name: 'Mango Juice 1L',
    category: ['Beverages', 'Juice'],
    brand: 'FreshCo',
    unit: 'pcs',
    cost: '2.5000',
    price: '3.49',
    minStock: '12',
    expiry: true,
  },
  {
    sku: 'BEV-COFF-500',
    name: 'Ground Coffee 500g',
    category: ['Beverages', 'Coffee & Tea'],
    unit: 'pk',
    cost: '7.5000',
    price: '9.99',
    minStock: '10',
  },
  {
    sku: 'DAI-MILK-1L',
    name: 'Fresh Milk 1L',
    category: ['Dairy', 'Milk'],
    brand: 'Sunrise Dairy',
    unit: 'pcs',
    cost: '1.1000',
    price: '1.59',
    minStock: '30',
    expiry: true,
  },
  {
    sku: 'DAI-YOGT-500',
    name: 'Plain Yogurt 500g',
    category: ['Dairy', 'Yogurt'],
    brand: 'Sunrise Dairy',
    unit: 'pcs',
    cost: '2.2000',
    price: '2.99',
    minStock: '20',
    expiry: true,
  },
  {
    sku: 'DAI-BUTR-250',
    name: 'Butter 250g',
    category: ['Dairy', 'Butter & Cheese'],
    brand: 'Sunrise Dairy',
    unit: 'pcs',
    cost: '3.2000',
    price: '4.29',
    minStock: '10',
    expiry: true,
  },
  {
    sku: 'BAK-BRED-WHT',
    name: 'White Bread Loaf',
    category: ['Bakery', 'Bread'],
    unit: 'pcs',
    cost: '1.8000',
    price: '2.49',
    minStock: '20',
    expiry: true,
  },
  {
    sku: 'STP-TEFF-KG',
    name: 'White Teff (per kg)',
    category: ['Staples', 'Grains & Flour'],
    brand: 'Golden Grain',
    unit: 'kg',
    cost: '3.5000',
    price: '4.49',
    wholesale: ['3.99', '25'],
    minStock: '50',
  },
  {
    sku: 'STP-FLOR-5KG',
    name: 'Wheat Flour 5kg',
    category: ['Staples', 'Grains & Flour'],
    brand: 'Golden Grain',
    unit: 'bag',
    cost: '4.2000',
    price: '5.49',
    minStock: '15',
  },
  {
    sku: 'STP-RICE-KG',
    name: 'Long Grain Rice (per kg)',
    category: ['Staples', 'Grains & Flour'],
    brand: 'Golden Grain',
    unit: 'kg',
    cost: '1.8000',
    price: '2.49',
    minStock: '40',
  },
  {
    sku: 'STP-OIL-3L',
    name: 'Sunflower Oil 3L',
    category: ['Staples', 'Cooking Oil'],
    unit: 'btl',
    cost: '7.8000',
    price: '9.99',
    wholesale: ['9.29', '6'],
    minStock: '12',
  },
  {
    sku: 'STP-SUGR-KG',
    name: 'Sugar (per kg)',
    category: ['Staples', 'Sugar & Salt'],
    unit: 'kg',
    cost: '1.1000',
    price: '1.49',
    minStock: '50',
  },
  {
    sku: 'STP-SALT-1KG',
    name: 'Iodized Salt 1kg',
    category: ['Staples', 'Sugar & Salt'],
    unit: 'pk',
    cost: '0.5500',
    price: '0.89',
    minStock: '30',
  },
  {
    sku: 'STP-PSTA-500',
    name: 'Spaghetti 500g',
    category: ['Staples', 'Pasta'],
    brand: 'Golden Grain',
    unit: 'pk',
    cost: '0.9500',
    price: '1.39',
    minStock: '40',
  },
  {
    sku: 'HH-DTRG-1KG',
    name: 'Laundry Detergent 1kg',
    category: ['Household', 'Cleaning'],
    brand: 'CleanHome',
    unit: 'pk',
    cost: '3.6000',
    price: '4.99',
    minStock: '15',
  },
  {
    sku: 'HH-TISU-4PK',
    name: 'Toilet Tissue 4-pack',
    category: ['Household', 'Paper Products'],
    brand: 'CleanHome',
    unit: 'pk',
    cost: '2.4000',
    price: '3.49',
    minStock: '20',
  },
  {
    sku: 'PC-SOAP-100',
    name: 'Bath Soap 100g',
    category: ['Personal Care', 'Soap & Body'],
    brand: 'Pure Care',
    unit: 'pcs',
    cost: '0.7000',
    price: '1.09',
    wholesale: ['0.95', '12'],
    minStock: '36',
  },
  {
    sku: 'PC-TPST-100',
    name: 'Toothpaste 100ml',
    category: ['Personal Care', 'Oral Care'],
    brand: 'Pure Care',
    unit: 'pcs',
    cost: '1.9000',
    price: '2.79',
    minStock: '24',
  },
];

export async function seedSampleCatalog(db: DbClient): Promise<{ products: number }> {
  // Categories (two levels).
  const categoryIds = new Map<string, string>();
  let order = 0;
  for (const [parentName, children] of Object.entries(CATEGORY_TREE)) {
    const parent = await db.category.upsert({
      where: { slug: slugify(parentName) },
      update: {},
      create: { name: parentName, slug: slugify(parentName), sortOrder: (order += 10) },
      select: { id: true },
    });
    categoryIds.set(parentName, parent.id);
    for (const child of children) {
      const slug = slugify(`${parentName} ${child}`);
      const created = await db.category.upsert({
        where: { slug },
        update: {},
        create: { name: child, slug, parentId: parent.id },
        select: { id: true },
      });
      categoryIds.set(`${parentName}/${child}`, created.id);
    }
  }

  const brandIds = new Map<string, string>();
  for (const name of BRANDS) {
    const brand = await db.brand.upsert({
      where: { name },
      update: {},
      create: { name },
      select: { id: true },
    });
    brandIds.set(name, brand.id);
  }

  const units = new Map(
    (await db.unit.findMany({ select: { id: true, abbreviation: true } })).map((u) => [
      u.abbreviation,
      u.id,
    ]),
  );
  const taxes = new Map(
    (await db.taxCategory.findMany({ select: { id: true, code: true } })).map((t) => [
      t.code,
      t.id,
    ]),
  );

  for (const [index, p] of PRODUCTS.entries()) {
    const unitId = units.get(p.unit);
    if (!unitId) throw new Error(`Seed unit ${p.unit} missing; run the reference seed first`);
    const data = {
      name: p.name,
      categoryId: categoryIds.get(`${p.category[0]}/${p.category[1]}`)!,
      brandId: p.brand ? brandIds.get(p.brand)! : null,
      unitId,
      taxCategoryId: taxes.get(p.tax ?? 'VAT') ?? null,
      purchasePrice: p.cost,
      sellingPrice: p.price,
      wholesalePrice: p.wholesale?.[0] ?? null,
      wholesaleMinQty: p.wholesale?.[1] ?? null,
      minStockLevel: p.minStock,
      trackExpiry: p.expiry ?? false,
      trackBatches: p.expiry ?? false,
    };
    await db.product.upsert({
      where: { sku: p.sku },
      update: {},
      // Sample barcodes come from the top of the internal range so they never
      // collide with barcodes generated for real products (which count up from 1).
      create: { ...data, sku: p.sku, barcode: buildInternalEan13(999_990_000 + index) },
    });
  }
  return { products: PRODUCTS.length };
}

/**
 * Product pictures for the sample catalog. The pictures live only in the upload
 * folder (DATA_DIR/uploads/products, not in git) under a fixed name derived from
 * the SKU (see `sampleImageName`). The seed sets them on products that have no
 * image yet, so a picture someone uploaded is never replaced; products whose
 * picture file is missing are skipped. Idempotent.
 */
export function sampleImageName(sku: string): string {
  const hex = createHash('sha256').update(`sample-product-image:${sku}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}.webp`;
}

export async function seedSampleImages(db: DbClient): Promise<{ images: number }> {
  let images = 0;
  for (const p of PRODUCTS) {
    const name = sampleImageName(p.sku);
    if (!existsSync(join(UPLOADS_DIR, 'products', name))) continue;
    const { count } = await db.product.updateMany({
      where: { sku: p.sku, imageUrl: null },
      data: { imageUrl: `/uploads/products/${name}` },
    });
    images += count;
  }
  return { images };
}

/**
 * Opening stock for the sample products at one branch, posted through the
 * stock ledger (so every unit has a movement record). Products that already
 * have stock movements at the branch are skipped, so the seed stays idempotent.
 */
export async function seedSampleStock(
  db: DbClient,
  branchId: string,
  performedById: string,
): Promise<{ stocked: number }> {
  const { stockLedger } = await import('../../src/services/stockLedger.service.js');
  const { addDays, businessDate } = await import('../../src/utils/time.js');
  const products = await db.product.findMany({
    where: { sku: { in: PRODUCTS.map((p) => p.sku) } },
    select: {
      id: true,
      sku: true,
      purchasePrice: true,
      minStockLevel: true,
      trackBatches: true,
      trackExpiry: true,
    },
  });
  const stocked = new Set(
    (
      await db.stockMovement.findMany({
        where: { branchId, productId: { in: products.map((p) => p.id) } },
        select: { productId: true },
        distinct: ['productId'],
      })
    ).map((m) => m.productId),
  );
  const todo = products.filter((p) => !stocked.has(p.id));
  if (todo.length === 0) return { stocked: 0 };

  await db.$transaction(async (tx) => {
    await stockLedger.apply(
      tx,
      todo.map((p, i) => ({
        direction: 'IN' as const,
        branchId,
        productId: p.id,
        // A few units below the reorder level so low-stock alerts have something to show.
        quantity:
          i % 7 === 3
            ? p.minStockLevel.dividedBy(2).floor().toString() || '1'
            : p.minStockLevel.times(3).toString(),
        unitCost: p.purchasePrice,
        type: 'OPENING_STOCK' as const,
        referenceType: 'OPENING' as const,
        referenceNo: 'SEED',
        note: 'Sample opening stock',
        performedById,
        ...(p.trackBatches
          ? {
              batch: {
                batchNumber: 'SEED-1',
                ...(p.trackExpiry ? { expiryDate: addDays(businessDate(), 30 + i) } : {}),
              },
            }
          : {}),
      })),
    );
  });
  return { stocked: todo.length };
}

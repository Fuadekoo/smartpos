import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/database.js';
import { isValidGtin } from '../../src/utils/barcode.js';
import { parseCsvWithHeader } from '../../src/utils/csv.js';
import { createSession, setupTestDatabase, type Session } from '../helpers/db.js';

const enabled = process.env.HAS_TEST_DATABASE === 'true';
const app = createApp();
const api = (path: string) => `/api/v1${path}`;

describe.skipIf(!enabled)('products', () => {
  let hq: string;
  let admin: Session;
  let cashier: Session;
  let categoryId: string;
  let childCategoryId: string;
  let pcs: string;
  let kg: string;

  const productBody = (overrides: Record<string, unknown> = {}) => ({
    name: 'Fresh Milk 1L',
    categoryId: childCategoryId,
    unitId: pcs,
    purchasePrice: '62.5',
    sellingPrice: 75,
    ...overrides,
  });

  beforeAll(async () => {
    ({ mainBranchId: hq } = await setupTestDatabase());
    admin = await createSession(app, { role: 'ADMIN', hasAllBranchAccess: true });
    cashier = await createSession(app, { role: 'CASHIER', branchIds: [hq] });
    categoryId = (await prisma.category.create({ data: { name: 'Dairy', slug: 'dairy' } })).id;
    childCategoryId = (
      await prisma.category.create({
        data: { name: 'Milk', slug: 'dairy-milk', parentId: categoryId },
      })
    ).id;
    pcs = (await prisma.unit.findFirstOrThrow({ where: { abbreviation: 'pcs' } })).id;
    kg = (await prisma.unit.findFirstOrThrow({ where: { abbreviation: 'kg' } })).id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('create', () => {
    it('generates SKU and barcode, applies default tax and formats money as strings', async () => {
      const res = await request(app)
        .post(api('/products'))
        .set(admin.auth)
        .send(productBody({ generateBarcode: true }));
      expect(res.status).toBe(201);
      const p = res.body.data;
      expect(p.sku).toMatch(/^SKU-\d{6}$/);
      expect(p.barcode).toMatch(/^200\d{10}$/);
      expect(isValidGtin(p.barcode)).toBe(true);
      expect(p).toMatchObject({
        sellingPrice: '75.00',
        purchasePrice: '62.5000',
        taxCategory: { code: 'VAT', rate: '15' },
        category: { name: 'Milk' },
        prices: [],
      });
      expect(
        await prisma.auditLog.count({ where: { action: 'PRODUCT_CREATED', entityId: p.id } }),
      ).toBe(1);
    });

    it('validates barcodes, money precision, references and whole-unit quantities', async () => {
      const badCheck = await request(app)
        .post(api('/products'))
        .set(admin.auth)
        .send(productBody({ barcode: '4006381333932' }));
      expect(badCheck.status).toBe(422);
      const badMoney = await request(app)
        .post(api('/products'))
        .set(admin.auth)
        .send(productBody({ sellingPrice: '10.555' }));
      expect(badMoney.status).toBe(422);
      const negative = await request(app)
        .post(api('/products'))
        .set(admin.auth)
        .send(productBody({ sellingPrice: -1 }));
      expect(negative.status).toBe(422);
      const badCategory = await request(app)
        .post(api('/products'))
        .set(admin.auth)
        .send(productBody({ categoryId: '3f1c2b7a-8d4e-4f6a-9b2c-1d3e5f7a9b0c' }));
      expect(badCategory.body.error.code).toBe('INVALID_CATEGORY');
      const fractional = await request(app)
        .post(api('/products'))
        .set(admin.auth)
        .send(productBody({ minStockLevel: '2.5' }));
      expect(fractional.status).toBe(422);
      const weighed = await request(app)
        .post(api('/products'))
        .set(admin.auth)
        .send(productBody({ name: 'Teff', unitId: kg, minStockLevel: '2.5', sku: 'teff-kg' }));
      expect(weighed.status).toBe(201);
      expect(weighed.body.data).toMatchObject({ sku: 'TEFF-KG', minStockLevel: '2.5' });
    });

    it('rejects duplicate SKUs and barcodes', async () => {
      await request(app)
        .post(api('/products'))
        .set(admin.auth)
        .send(productBody({ sku: 'DUP-1', barcode: '4006381333931' }))
        .expect(201);
      expect(
        (
          await request(app)
            .post(api('/products'))
            .set(admin.auth)
            .send(productBody({ sku: 'dup-1' }))
        ).status,
      ).toBe(409);
      expect(
        (
          await request(app)
            .post(api('/products'))
            .set(admin.auth)
            .send(productBody({ barcode: '4006381333931' }))
        ).status,
      ).toBe(409);
    });

    it('forces batch tracking when expiry tracking is on', async () => {
      const res = await request(app)
        .post(api('/products'))
        .set(admin.auth)
        .send(productBody({ trackExpiry: true, trackBatches: false }));
      expect(res.body.data).toMatchObject({ trackExpiry: true, trackBatches: true });
    });

    it('hides cost from cashiers', async () => {
      const created = await request(app).post(api('/products')).set(admin.auth).send(productBody());
      const res = await request(app)
        .get(api(`/products/${created.body.data.id}`))
        .set(cashier.auth);
      expect(res.status).toBe(200);
      expect(res.body.data.purchasePrice).toBeNull();
      expect(
        (await request(app).post(api('/products')).set(cashier.auth).send(productBody())).status,
      ).toBe(403);
    });
  });

  describe('search and lookup', () => {
    it('searches by name, SKU and barcode and filters by parent category', async () => {
      await request(app)
        .post(api('/products'))
        .set(admin.auth)
        .send(productBody({ name: 'Chocolate Yogurt Cup', sku: 'YOG-CHOC' }));
      const byName = await request(app).get(api('/products?search=yogurt')).set(cashier.auth);
      expect(byName.body.data.map((p: { sku: string }) => p.sku)).toContain('YOG-CHOC');
      const bySku = await request(app).get(api('/products?search=yog-ch')).set(cashier.auth);
      expect(bySku.body.data[0].sku).toBe('YOG-CHOC');

      const parent = await request(app)
        .get(api(`/products?categoryId=${categoryId}&limit=100`))
        .set(cashier.auth);
      expect(parent.body.meta.pagination.total).toBeGreaterThan(0);
      const exact = await request(app)
        .get(api(`/products?categoryId=${categoryId}&includeSubcategories=false`))
        .set(cashier.auth);
      expect(exact.body.meta.pagination.total).toBe(0);

      const priced = await request(app)
        .get(api('/products?minPrice=70&maxPrice=80&sortBy=sellingPrice'))
        .set(cashier.auth);
      expect(
        priced.body.data.every((p: { sellingPrice: string }) => Number(p.sellingPrice) === 75),
      ).toBe(true);
    });

    it('looks up by scanned barcode or SKU and ignores inactive products', async () => {
      const created = await request(app)
        .post(api('/products'))
        .set(admin.auth)
        .send(
          productBody({
            sku: 'SCAN-ME',
            barcode: '036000291452',
            wholesalePrice: '70',
            wholesaleMinQty: '6',
          }),
        );
      const byBarcode = await request(app)
        .get(api(`/products/lookup?code=036000291452&branchId=${hq}`))
        .set(cashier.auth);
      expect(byBarcode.status).toBe(200);
      expect(byBarcode.body.data).toMatchObject({
        product: { sku: 'SCAN-ME' },
        price: { unitPrice: '75.00', source: 'BASE' },
      });

      const bulk = await request(app)
        .get(api('/products/lookup?code=scan-me&quantity=6'))
        .set(cashier.auth);
      expect(bulk.body.data.price).toMatchObject({ unitPrice: '70.00', source: 'WHOLESALE' });

      await request(app)
        .patch(api(`/products/${created.body.data.id}`))
        .set(admin.auth)
        .send({ isActive: false })
        .expect(200);
      expect(
        (await request(app).get(api('/products/lookup?code=SCAN-ME')).set(cashier.auth)).status,
      ).toBe(404);
    });
  });

  describe('price lists', () => {
    it('adds tiered, member and branch prices that drive price resolution', async () => {
      const created = await request(app)
        .post(api('/products'))
        .set(admin.auth)
        .send(productBody({ sku: 'PRICED' }));
      const id = created.body.data.id as string;

      const tier = await request(app)
        .post(api(`/products/${id}/prices`))
        .set(admin.auth)
        .send({ priceType: 'RETAIL', price: '70', minQuantity: '12' });
      expect(tier.status).toBe(201);
      await request(app)
        .post(api(`/products/${id}/prices`))
        .set(admin.auth)
        .send({ priceType: 'MEMBER', price: '72' })
        .expect(201);
      await request(app)
        .post(api(`/products/${id}/prices`))
        .set(admin.auth)
        .send({ priceType: 'RETAIL', price: '80', branchId: hq })
        .expect(201);

      const resolve = (query: string) =>
        request(app)
          .get(api(`/products/${id}/price?${query}`))
          .set(cashier.auth);
      expect((await resolve('quantity=1')).body.data).toMatchObject({
        unitPrice: '75.00',
        source: 'BASE',
      });
      expect((await resolve(`quantity=1&branchId=${hq}`)).body.data.unitPrice).toBe('80.00');
      expect((await resolve('quantity=1&member=true')).body.data).toMatchObject({
        unitPrice: '72.00',
        priceType: 'MEMBER',
      });
      expect((await resolve('quantity=12')).body.data).toMatchObject({
        unitPrice: '70.00',
        lineSubtotal: '840.00',
      });

      const bad = await request(app)
        .post(api(`/products/${id}/prices`))
        .set(admin.auth)
        .send({ priceType: 'SPECIAL', price: '60', startsAt: '2026-12-31', endsAt: '2026-12-01' });
      expect(bad.status).toBe(422);

      await request(app)
        .delete(api(`/products/${id}/prices/${tier.body.data.id}`))
        .set(admin.auth)
        .expect(204);
      expect(
        (
          await request(app)
            .get(api(`/products/${id}/prices`))
            .set(admin.auth)
        ).body.data,
      ).toHaveLength(2);
    });

    it('limits branch prices to branches the user can access', async () => {
      const other = await prisma.branch.create({ data: { code: 'OTHER', name: 'Other' } });
      const manager = await createSession(app, { role: 'MANAGER', branchIds: [hq] });
      const created = await request(app).post(api('/products')).set(admin.auth).send(productBody());
      const res = await request(app)
        .post(api(`/products/${created.body.data.id}/prices`))
        .set(manager.auth)
        .send({ priceType: 'RETAIL', price: '1', branchId: other.id });
      expect(res.body.error.code).toBe('BRANCH_ACCESS_DENIED');
    });
  });

  describe('update and delete', () => {
    it('audits price changes', async () => {
      const created = await request(app).post(api('/products')).set(admin.auth).send(productBody());
      const res = await request(app)
        .patch(api(`/products/${created.body.data.id}`))
        .set(admin.auth)
        .send({ sellingPrice: '79.99' });
      expect(res.body.data.sellingPrice).toBe('79.99');
      const audit = await prisma.auditLog.findFirst({
        where: { action: 'PRODUCT_PRICE_CHANGED', entityId: created.body.data.id },
      });
      expect(audit?.oldValues).toMatchObject({ sellingPrice: '75' });
      expect(audit?.newValues).toMatchObject({ sellingPrice: '79.99' });
    });

    it('hard-deletes unused products and archives products with history', async () => {
      const unused = await request(app).post(api('/products')).set(admin.auth).send(productBody());
      const del = await request(app)
        .delete(api(`/products/${unused.body.data.id}`))
        .set(admin.auth);
      expect(del.body.data.mode).toBe('hard');
      expect(await prisma.product.findUnique({ where: { id: unused.body.data.id } })).toBeNull();

      const used = await request(app).post(api('/products')).set(admin.auth).send(productBody());
      await prisma.inventory.create({
        data: { branchId: hq, productId: used.body.data.id, quantity: '0' },
      });
      const archived = await request(app)
        .delete(api(`/products/${used.body.data.id}`))
        .set(admin.auth);
      expect(archived.body.data.mode).toBe('soft');
      expect(
        (
          await request(app)
            .get(api(`/products/${used.body.data.id}`))
            .set(admin.auth)
        ).status,
      ).toBe(404);

      const restored = await request(app)
        .post(api(`/products/${used.body.data.id}/restore`))
        .set(admin.auth);
      expect(restored.body.data.isActive).toBe(true);
    });

    it('blocks changing unit or batch tracking while stock exists', async () => {
      const created = await request(app).post(api('/products')).set(admin.auth).send(productBody());
      await prisma.inventory.create({
        data: { branchId: hq, productId: created.body.data.id, quantity: '5' },
      });
      const res = await request(app)
        .patch(api(`/products/${created.body.data.id}`))
        .set(admin.auth)
        .send({ trackBatches: true });
      expect(res.body.error.code).toBe('STOCK_EXISTS');
      const del = await request(app)
        .delete(api(`/products/${created.body.data.id}`))
        .set(admin.auth);
      expect(del.body.error.code).toBe('STOCK_EXISTS');
    });
  });

  describe('import and export', () => {
    const csv = [
      'sku,barcode,name,category,brand,unit,taxCode,purchasePrice,sellingPrice,wholesalePrice,wholesaleMinQty,minStockLevel,trackExpiry',
      'IMP-1,,"Sunflower Oil, 3L",Staples > Cooking Oil,Golden,btl,VAT,640,750,715,6,12,no',
      'IMP-2,96385074,Sugar per kg,Staples > Sugar,,kg,EXEMPT,105,125,,,50.5,',
    ].join('\n');

    it('reports every row error and saves nothing', async () => {
      const bad = [
        'sku,name,category,unit,sellingPrice',
        'BAD-1,,Staples,pcs,10',
        'BAD-2,Thing,Unknown Category,parsec,abc',
        'BAD-2,Dup,Staples,pcs,5',
      ].join('\n');
      const res = await request(app)
        .post(api('/products/import'))
        .set(admin.auth)
        .set('Content-Type', 'text/csv')
        .send(bad);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('IMPORT_VALIDATION_FAILED');
      const errors = res.body.error.details.errors as Array<{ row: number; field: string }>;
      expect(errors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ row: 2, field: 'name' }),
          expect.objectContaining({ row: 3, field: 'sellingPrice' }),
          expect.objectContaining({ row: 4, field: 'sku' }),
        ]),
      );
      expect(await prisma.product.count({ where: { sku: { startsWith: 'BAD-' } } })).toBe(0);
    });

    it('dry-runs, then imports with createMissing, creating category paths and brands', async () => {
      const dry = await request(app)
        .post(api('/products/import?dryRun=true&createMissing=true'))
        .set(admin.auth)
        .set('Content-Type', 'text/csv')
        .send(csv);
      expect(dry.status).toBe(200);
      expect(dry.body.data).toMatchObject({
        dryRun: true,
        created: 2,
        updated: 0,
        brandsCreated: ['Golden'],
      });
      expect(await prisma.product.count({ where: { sku: { startsWith: 'IMP-' } } })).toBe(0);

      const missing = await request(app)
        .post(api('/products/import'))
        .set(admin.auth)
        .set('Content-Type', 'text/csv')
        .send(csv);
      expect(missing.status).toBe(422);

      const res = await request(app)
        .post(api('/products/import?createMissing=true'))
        .set(admin.auth)
        .set('Content-Type', 'text/csv')
        .send(csv);
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        created: 2,
        categoriesCreated: ['Staples > Cooking Oil', 'Staples > Sugar'],
      });

      const oil = await prisma.product.findUniqueOrThrow({
        where: { sku: 'IMP-1' },
        include: { category: { include: { parent: true } }, brand: true, taxCategory: true },
      });
      expect(oil.name).toBe('Sunflower Oil, 3L');
      expect(oil.category.parent?.name).toBe('Staples');
      expect(oil.brand?.name).toBe('Golden');
      expect(oil.wholesalePrice?.toFixed(2)).toBe('715.00');
      const sugar = await prisma.product.findUniqueOrThrow({
        where: { sku: 'IMP-2' },
        include: { taxCategory: true },
      });
      expect(sugar.taxCategory?.code).toBe('EXEMPT');
      expect(sugar.minStockLevel.toString()).toBe('50.5');
    });

    it('upserts by SKU from JSON and rejects existing SKUs in create mode', async () => {
      const rows = [
        {
          sku: 'IMP-1',
          name: 'Sunflower Oil 3L (new)',
          category: 'Staples > Cooking Oil',
          unit: 'btl',
          sellingPrice: 760,
        },
      ];
      const create = await request(app)
        .post(api('/products/import'))
        .set(admin.auth)
        .send({ rows });
      expect(create.status).toBe(422);
      const upsert = await request(app)
        .post(api('/products/import?mode=upsert'))
        .set(admin.auth)
        .send({ rows });
      expect(upsert.body.data).toMatchObject({ created: 0, updated: 1 });
      const oil = await prisma.product.findUniqueOrThrow({ where: { sku: 'IMP-1' } });
      expect(oil.sellingPrice.toFixed(2)).toBe('760.00');
      expect(oil.wholesalePrice).toBeNull();
    });

    it('exports CSV in the import layout (round-trippable)', async () => {
      const res = await request(app).get(api('/products/export?search=IMP-')).set(admin.auth);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/csv/);
      expect(res.headers['content-disposition']).toMatch(/attachment; filename="products-.*\.csv"/);
      const rows = parseCsvWithHeader(res.text);
      expect(rows.map((r) => r.sku).sort()).toEqual(['IMP-1', 'IMP-2']);
      expect(rows.find((r) => r.sku === 'IMP-2')).toMatchObject({
        category: 'Staples > Sugar',
        unit: 'kg',
        taxCode: 'EXEMPT',
        sellingPrice: '125.00',
      });

      const reimport = await request(app)
        .post(api('/products/import?mode=upsert&dryRun=true'))
        .set(admin.auth)
        .set('Content-Type', 'text/csv')
        .send(res.text);
      expect(reimport.body.data).toMatchObject({ updated: 2, created: 0 });
    });

    it('requires import/export permissions', async () => {
      expect((await request(app).get(api('/products/export')).set(cashier.auth)).status).toBe(403);
      expect(
        (await request(app).post(api('/products/import')).set(cashier.auth).send({ rows: [] }))
          .status,
      ).toBe(403);
      const template = await request(app).get(api('/products/import/template')).set(admin.auth);
      expect(template.text.split('\r\n')[0]).toContain('sku,barcode,name');
    });
  });
});

/** Full CRUD lifecycles for catalog reference data and expense records. */
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/database.js';
import { businessDate } from '../../src/utils/time.js';
import {
  createSession,
  createTestProduct,
  setupTestDatabase,
  type Session,
} from '../helpers/db.js';

const enabled = process.env.HAS_TEST_DATABASE === 'true';
const app = createApp();
const api = (path: string) => `/api/v1${path}`;

describe.skipIf(!enabled)('catalog and expense CRUD lifecycles', () => {
  let hq: string;
  let admin: Session;
  let cashier: Session;

  beforeAll(async () => {
    ({ mainBranchId: hq } = await setupTestDatabase());
    admin = await createSession(app, { role: 'ADMIN', hasAllBranchAccess: true, branchIds: [hq] });
    cashier = await createSession(app, { role: 'CASHIER', branchIds: [hq] });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('brands: create, list, search, get, update, delete', async () => {
    const created = await request(app)
      .post(api('/brands'))
      .set(admin.auth)
      .send({ name: 'Lifecycle Brand', description: 'Test' });
    expect(created.status).toBe(201);
    const id = created.body.data.id as string;

    const list = await request(app)
      .get(api('/brands?search=lifecycle&sortBy=name&sortOrder=asc'))
      .set(cashier.auth);
    expect(list.body.data.map((b: { id: string }) => b.id)).toEqual([id]);
    expect(
      (
        await request(app)
          .get(api(`/brands/${id}`))
          .set(cashier.auth)
      ).body.data,
    ).toMatchObject({ name: 'Lifecycle Brand', productCount: 0 });

    const updated = await request(app)
      .patch(api(`/brands/${id}`))
      .set(admin.auth)
      .send({ name: 'Lifecycle Brand 2' });
    expect(updated.body.data.name).toBe('Lifecycle Brand 2');
    expect(
      (await request(app).get(api('/brands?isActive=true')).set(cashier.auth)).body.data.length,
    ).toBeGreaterThan(0);

    expect(
      (
        await request(app)
          .delete(api(`/brands/${id}`))
          .set(admin.auth)
      ).status,
    ).toBe(204);
    expect(
      (
        await request(app)
          .get(api(`/brands/${id}`))
          .set(cashier.auth)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .patch(api(`/brands/${id}`))
          .set(admin.auth)
          .send({ name: 'x' })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .delete(api(`/brands/${id}`))
          .set(admin.auth)
      ).status,
    ).toBe(404);
  });

  it('units: create, list, get, update, delete, and in-use protection', async () => {
    const created = await request(app)
      .post(api('/units'))
      .set(admin.auth)
      .send({ name: 'Crate', abbreviation: 'crt' });
    expect(created.body.data).toMatchObject({ allowDecimal: false, isActive: true });
    const id = created.body.data.id as string;

    expect(
      (await request(app).get(api('/units?search=crt')).set(cashier.auth)).body.data,
    ).toHaveLength(1);
    expect(
      (
        await request(app)
          .get(api(`/units/${id}`))
          .set(cashier.auth)
      ).body.data.abbreviation,
    ).toBe('crt');
    const updated = await request(app)
      .patch(api(`/units/${id}`))
      .set(admin.auth)
      .send({ allowDecimal: true, name: 'Crate (bulk)' });
    expect(updated.body.data).toMatchObject({ allowDecimal: true, name: 'Crate (bulk)' });
    expect(
      (
        await request(app)
          .post(api('/units'))
          .set(admin.auth)
          .send({ name: 'Crate 2', abbreviation: 'crt' })
      ).status,
    ).toBe(409);

    const product = await createTestProduct();
    await prisma.product.update({ where: { id: product.id }, data: { unitId: id } });
    expect(
      (
        await request(app)
          .delete(api(`/units/${id}`))
          .set(admin.auth)
      ).status,
    ).toBe(409);
    await prisma.product.delete({ where: { id: product.id } });
    expect(
      (
        await request(app)
          .delete(api(`/units/${id}`))
          .set(admin.auth)
      ).status,
    ).toBe(204);
    expect(
      (
        await request(app)
          .get(api(`/units/${id}`))
          .set(admin.auth)
      ).status,
    ).toBe(404);
  });

  it('tax categories: create, list, get, update rate, deactivate, delete', async () => {
    const created = await request(app)
      .post(api('/tax-categories'))
      .set(admin.auth)
      .send({ name: 'Excise', code: 'exc', rate: '10.5' });
    expect(created.body.data).toMatchObject({ code: 'EXC', rate: '10.5', isDefault: false });
    const id = created.body.data.id as string;

    expect(
      (await request(app).get(api('/tax-categories?search=exc')).set(cashier.auth)).body.data,
    ).toHaveLength(1);
    expect(
      (
        await request(app)
          .get(api(`/tax-categories/${id}`))
          .set(cashier.auth)
      ).body.data.name,
    ).toBe('Excise');
    expect(
      (
        await request(app)
          .patch(api(`/tax-categories/${id}`))
          .set(admin.auth)
          .send({ rate: '12' })
      ).body.data.rate,
    ).toBe('12');
    expect(
      (
        await request(app)
          .patch(api(`/tax-categories/${id}`))
          .set(admin.auth)
          .send({ isDefault: true, isActive: false })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .patch(api(`/tax-categories/${id}`))
          .set(admin.auth)
          .send({ isActive: false })
      ).body.data,
    ).toMatchObject({ isActive: false, isDefault: false });

    const product = await createTestProduct();
    await prisma.product.update({ where: { id: product.id }, data: { taxCategoryId: id } });
    expect(
      (
        await request(app)
          .delete(api(`/tax-categories/${id}`))
          .set(admin.auth)
      ).status,
    ).toBe(409);
    await prisma.product.update({ where: { id: product.id }, data: { taxCategoryId: null } });
    expect(
      (
        await request(app)
          .delete(api(`/tax-categories/${id}`))
          .set(admin.auth)
      ).status,
    ).toBe(204);
    expect(
      (
        await request(app)
          .get(api(`/tax-categories/${id}`))
          .set(admin.auth)
      ).status,
    ).toBe(404);
  });

  it('categories: get, update, rename slug, deactivate and not-found paths', async () => {
    const created = await request(app)
      .post(api('/categories'))
      .set(admin.auth)
      .send({ name: 'Frozen Food', description: 'Freezer items' });
    const id = created.body.data.id as string;
    expect(
      (
        await request(app)
          .get(api(`/categories/${id}`))
          .set(cashier.auth)
      ).body.data,
    ).toMatchObject({ slug: 'frozen-food', childCount: 0 });
    const renamed = await request(app)
      .patch(api(`/categories/${id}`))
      .set(admin.auth)
      .send({ name: 'Frozen Goods', sortOrder: 5, isActive: false });
    expect(renamed.body.data).toMatchObject({
      name: 'Frozen Goods',
      slug: 'frozen-goods',
      sortOrder: 5,
      isActive: false,
    });
    const inactiveTree = await request(app)
      .get(api('/categories/tree?isActive=false'))
      .set(cashier.auth);
    expect(inactiveTree.body.data.map((n: { id: string }) => n.id)).toContain(id);
    const missing = '3f1c2b7a-8d4e-4f6a-9b2c-1d3e5f7a9b0c';
    expect(
      (
        await request(app)
          .get(api(`/categories/${missing}`))
          .set(cashier.auth)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .patch(api(`/categories/${missing}`))
          .set(admin.auth)
          .send({ name: 'x' })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .post(api('/categories'))
          .set(admin.auth)
          .send({ name: 'Orphan', parentId: missing })
      ).body.error.code,
    ).toBe('INVALID_PARENT');
  });

  it('products: update fields, barcode generation, and price list updates', async () => {
    const product = await createTestProduct({ sellingPrice: '20.00' });
    const updated = await request(app)
      .patch(api(`/products/${product.id}`))
      .set(admin.auth)
      .send({
        name: 'Renamed product',
        description: 'New description',
        generateBarcode: true,
        minStockLevel: '4',
        wholesalePrice: '18',
        wholesaleMinQty: '10',
      });
    expect(updated.body.data).toMatchObject({
      name: 'Renamed product',
      minStockLevel: '4',
      wholesalePrice: '18.00',
      barcode: expect.stringMatching(/^200\d{10}$/),
    });

    const price = await request(app)
      .post(api(`/products/${product.id}/prices`))
      .set(admin.auth)
      .send({ priceType: 'SPECIAL', price: '15' });
    const patched = await request(app)
      .patch(api(`/products/${product.id}/prices/${price.body.data.id}`))
      .set(admin.auth)
      .send({ price: '16', isActive: false });
    expect(patched.body.data).toMatchObject({ price: '16.00', isActive: false });
    const missing = '3f1c2b7a-8d4e-4f6a-9b2c-1d3e5f7a9b0c';
    expect(
      (
        await request(app)
          .patch(api(`/products/${product.id}/prices/${missing}`))
          .set(admin.auth)
          .send({ price: '1' })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .get(api(`/products/${missing}`))
          .set(admin.auth)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .get(api(`/products/${product.id}/prices`))
          .set(cashier.auth)
      ).body.data,
    ).toHaveLength(1);
  });

  it('expenses and categories: edit, rename, deactivate', async () => {
    const category = await request(app)
      .post(api('/expense-categories'))
      .set(admin.auth)
      .send({ name: 'Cleaning services' });
    const renamed = await request(app)
      .patch(api(`/expense-categories/${category.body.data.id}`))
      .set(admin.auth)
      .send({ name: 'Cleaning', isActive: true });
    expect(renamed.body.data.name).toBe('Cleaning');
    expect(
      (
        await request(app).get(api('/expense-categories?isActive=true')).set(admin.auth)
      ).body.data.map((c: { name: string }) => c.name),
    ).toContain('Cleaning');

    const expense = await request(app).post(api('/expenses')).set(admin.auth).send({
      branchId: hq,
      categoryId: category.body.data.id,
      amount: '45',
      paymentMethod: 'CARD',
      description: 'Window cleaning',
      expenseDate: businessDate(),
    });
    const id = expense.body.data.id as string;
    const edited = await request(app)
      .patch(api(`/expenses/${id}`))
      .set(admin.auth)
      .send({ description: 'Window and floor cleaning', payee: 'CleanCo', reference: 'INV-77' });
    expect(edited.body.data).toMatchObject({
      description: 'Window and floor cleaning',
      payee: 'CleanCo',
      reference: 'INV-77',
      amount: '45.00',
    });
    expect(
      (
        await request(app)
          .get(api(`/expenses/${id}`))
          .set(admin.auth)
      ).body.data.payee,
    ).toBe('CleanCo');
    expect(
      (await request(app).get(api('/expenses?search=cleaning&paymentMethod=CARD')).set(admin.auth))
        .body.data,
    ).toHaveLength(1);

    await prisma.expenseCategory.update({
      where: { id: category.body.data.id },
      data: { isActive: false },
    });
    const blocked = await request(app).post(api('/expenses')).set(admin.auth).send({
      branchId: hq,
      categoryId: category.body.data.id,
      amount: '1',
      paymentMethod: 'CASH',
      description: 'x',
      expenseDate: businessDate(),
    });
    expect(blocked.body.error.code).toBe('INVALID_CATEGORY');
  });
});

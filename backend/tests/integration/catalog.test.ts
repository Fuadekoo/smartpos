import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/database.js';
import { createSession, setupTestDatabase, type Session } from '../helpers/db.js';

const enabled = process.env.HAS_TEST_DATABASE === 'true';
const app = createApp();
const api = (path: string) => `/api/v1${path}`;

describe.skipIf(!enabled)('branches & catalog', () => {
  let hq: string;
  let admin: Session & { user: { id: string } };
  let cashier: Session;

  beforeAll(async () => {
    ({ mainBranchId: hq } = await setupTestDatabase());
    admin = await createSession(app, { role: 'ADMIN', hasAllBranchAccess: true });
    cashier = await createSession(app, { role: 'CASHIER', branchIds: [hq] });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('branches', () => {
    it('creates a branch, normalises the code and grants the manager access', async () => {
      const manager = await createSession(app, { role: 'MANAGER', branchIds: [hq] });
      const res = await request(app).post(api('/branches')).set(admin.auth).send({
        code: 'bole-1',
        name: 'Bole Branch',
        city: 'Addis Ababa',
        managerId: manager.user.id,
      });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        code: 'BOLE-1',
        manager: { id: manager.user.id },
        isActive: true,
      });

      const access = await prisma.userBranch.findUnique({
        where: { userId_branchId: { userId: manager.user.id, branchId: res.body.data.id } },
      });
      expect(access).not.toBeNull();

      const dup = await request(app)
        .post(api('/branches'))
        .set(admin.auth)
        .send({ code: 'BOLE-1', name: 'Again' });
      expect(dup.status).toBe(409);
    });

    it('scopes the list to branches the user can access', async () => {
      const managerAccess = await createSession(app, { role: 'MANAGER', branchIds: [hq] });
      const res = await request(app).get(api('/branches?limit=50')).set(managerAccess.auth);
      expect(res.body.data.map((b: { code: string }) => b.code)).toEqual(['HQ']);
      const other = await prisma.branch.findFirstOrThrow({ where: { code: 'BOLE-1' } });
      expect(
        (
          await request(app)
            .get(api(`/branches/${other.id}`))
            .set(managerAccess.auth)
        ).status,
      ).toBe(403);
    });

    it('requires branches:manage to change branches', async () => {
      const res = await request(app)
        .post(api('/branches'))
        .set(cashier.auth)
        .send({ code: 'X1', name: 'X' });
      expect(res.status).toBe(403);
    });

    it('deactivates a branch but never the last active one or one with open shifts', async () => {
      const branch = await request(app)
        .post(api('/branches'))
        .set(admin.auth)
        .send({ code: 'TMP', name: 'Temp' });
      const id = branch.body.data.id as string;

      const register = await prisma.cashRegister.create({
        data: { branchId: id, code: 'R1', name: 'Till' },
      });
      await prisma.cashShift.create({
        data: {
          shiftNumber: `SH-${Date.now()}`,
          cashRegisterId: register.id,
          branchId: id,
          cashierId: admin.user.id,
          openingBalance: '0',
        },
      });
      const blocked = await request(app)
        .post(api(`/branches/${id}/deactivate`))
        .set(admin.auth);
      expect(blocked.body.error.code).toBe('OPEN_SHIFTS');

      await prisma.cashShift.updateMany({
        where: { branchId: id },
        data: { status: 'CLOSED', closedAt: new Date(), actualCash: '0', expectedCash: '0' },
      });
      expect(
        (
          await request(app)
            .post(api(`/branches/${id}/deactivate`))
            .set(admin.auth)
        ).body.data.isActive,
      ).toBe(false);

      await prisma.branch.updateMany({ where: { id: { not: hq } }, data: { isActive: false } });
      const last = await request(app)
        .post(api(`/branches/${hq}/deactivate`))
        .set(admin.auth);
      expect(last.body.error.code).toBe('LAST_ACTIVE_BRANCH');
      await prisma.branch.updateMany({ data: { isActive: true } });
    });
  });

  describe('categories', () => {
    it('builds a tree with subcategories and unique slugs', async () => {
      const parent = await request(app)
        .post(api('/categories'))
        .set(admin.auth)
        .send({ name: 'Beverages' });
      expect(parent.status).toBe(201);
      expect(parent.body.data.slug).toBe('beverages');
      const child = await request(app)
        .post(api('/categories'))
        .set(admin.auth)
        .send({ name: 'Soft Drinks', parentId: parent.body.data.id });
      expect(child.body.data).toMatchObject({
        parentId: parent.body.data.id,
        parent: { name: 'Beverages' },
      });

      // Same name at the same level conflicts; at another level it is fine (slug gets a suffix).
      expect(
        (await request(app).post(api('/categories')).set(admin.auth).send({ name: 'beverages' }))
          .status,
      ).toBe(409);
      const nested = await request(app)
        .post(api('/categories'))
        .set(admin.auth)
        .send({ name: 'Beverages', parentId: child.body.data.id });
      expect(nested.body.data.slug).toBe('beverages-2');

      const tree = await request(app).get(api('/categories/tree')).set(cashier.auth);
      expect(tree.status).toBe(200);
      const bev = tree.body.data.find((n: { name: string }) => n.name === 'Beverages');
      expect(bev.children[0]).toMatchObject({
        name: 'Soft Drinks',
        children: [{ name: 'Beverages' }],
      });

      const roots = await request(app).get(api('/categories?parentId=root')).set(cashier.auth);
      expect(roots.body.data.every((c: { parentId: string | null }) => c.parentId === null)).toBe(
        true,
      );
    });

    it('rejects moving a category under its own descendant', async () => {
      const a = await request(app)
        .post(api('/categories'))
        .set(admin.auth)
        .send({ name: 'Level A' });
      const b = await request(app)
        .post(api('/categories'))
        .set(admin.auth)
        .send({ name: 'Level B', parentId: a.body.data.id });
      const c = await request(app)
        .post(api('/categories'))
        .set(admin.auth)
        .send({ name: 'Level C', parentId: b.body.data.id });

      const cycle = await request(app)
        .patch(api(`/categories/${a.body.data.id}`))
        .set(admin.auth)
        .send({ parentId: c.body.data.id });
      expect(cycle.status).toBe(422);
      expect(cycle.body.error.code).toBe('CATEGORY_CYCLE');
      const self = await request(app)
        .patch(api(`/categories/${a.body.data.id}`))
        .set(admin.auth)
        .send({ parentId: a.body.data.id });
      expect(self.body.error.code).toBe('CATEGORY_CYCLE');
    });

    it('only deletes empty categories', async () => {
      const parent = await request(app)
        .post(api('/categories'))
        .set(admin.auth)
        .send({ name: 'Deletable' });
      await request(app)
        .post(api('/categories'))
        .set(admin.auth)
        .send({ name: 'Child', parentId: parent.body.data.id });
      expect(
        (
          await request(app)
            .delete(api(`/categories/${parent.body.data.id}`))
            .set(admin.auth)
        ).status,
      ).toBe(409);

      const empty = await request(app)
        .post(api('/categories'))
        .set(admin.auth)
        .send({ name: 'Empty' });
      expect(
        (
          await request(app)
            .delete(api(`/categories/${empty.body.data.id}`))
            .set(admin.auth)
        ).status,
      ).toBe(204);
    });

    it('lets cashiers read but not modify the catalog', async () => {
      expect((await request(app).get(api('/categories')).set(cashier.auth)).status).toBe(200);
      expect(
        (await request(app).post(api('/categories')).set(cashier.auth).send({ name: 'Nope' }))
          .status,
      ).toBe(403);
    });
  });

  describe('brands, units and tax categories', () => {
    it('manages brands and protects brands in use', async () => {
      const brand = await request(app)
        .post(api('/brands'))
        .set(admin.auth)
        .send({ name: 'FreshCo' });
      expect(brand.status).toBe(201);
      expect(
        (await request(app).post(api('/brands')).set(admin.auth).send({ name: 'FreshCo' })).status,
      ).toBe(409);

      const unit = await prisma.unit.findFirstOrThrow({ where: { abbreviation: 'pcs' } });
      const category = await prisma.category.create({
        data: { name: 'Brand test', slug: `brand-test-${Date.now()}` },
      });
      await prisma.product.create({
        data: {
          name: 'Branded',
          sku: `BR-${Date.now()}`,
          categoryId: category.id,
          unitId: unit.id,
          brandId: brand.body.data.id,
          sellingPrice: '1',
        },
      });
      expect(
        (
          await request(app)
            .delete(api(`/brands/${brand.body.data.id}`))
            .set(admin.auth)
        ).status,
      ).toBe(409);
      const off = await request(app)
        .patch(api(`/brands/${brand.body.data.id}`))
        .set(admin.auth)
        .send({ isActive: false });
      expect(off.body.data).toMatchObject({ isActive: false, productCount: 1 });
    });

    it('blocks turning off decimals for a unit in use', async () => {
      const kg = await prisma.unit.findFirstOrThrow({ where: { abbreviation: 'kg' } });
      const category = await prisma.category.create({
        data: { name: 'Unit test', slug: `unit-test-${Date.now()}` },
      });
      await prisma.product.create({
        data: {
          name: 'Sugar',
          sku: `SG-${Date.now()}`,
          categoryId: category.id,
          unitId: kg.id,
          sellingPrice: '1',
        },
      });
      const res = await request(app)
        .patch(api(`/units/${kg.id}`))
        .set(admin.auth)
        .send({ allowDecimal: false });
      expect(res.body.error.code).toBe('UNIT_IN_USE');
    });

    it('keeps exactly one default tax category', async () => {
      const created = await request(app)
        .post(api('/tax-categories'))
        .set(admin.auth)
        .send({ name: 'Turnover tax', code: 'tot', rate: 2, isDefault: true });
      expect(created.status).toBe(201);
      expect(created.body.data).toMatchObject({ code: 'TOT', rate: '2', isDefault: true });

      const defaults = await prisma.taxCategory.findMany({ where: { isDefault: true } });
      expect(defaults.map((t) => t.code)).toEqual(['TOT']);

      expect(
        (
          await request(app)
            .post(api('/tax-categories'))
            .set(admin.auth)
            .send({ name: 'Bad', code: 'BAD', rate: '150' })
        ).status,
      ).toBe(422);
      expect(
        (
          await request(app)
            .post(api('/tax-categories'))
            .set(admin.auth)
            .send({ name: 'Bad', code: 'BAD', rate: '1.23456' })
        ).status,
      ).toBe(422);

      // Restore VAT as default for other suites.
      const vat = await prisma.taxCategory.findUniqueOrThrow({ where: { code: 'VAT' } });
      await request(app)
        .patch(api(`/tax-categories/${vat.id}`))
        .set(admin.auth)
        .send({ isDefault: true })
        .expect(200);
    });
  });
});

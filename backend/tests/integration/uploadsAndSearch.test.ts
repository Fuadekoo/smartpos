import { utimes } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/database.js';
import { runMaintenance } from '../../src/jobs/maintenance.job.js';
import { UPLOADS_DIR } from '../../src/services/upload.service.js';
import {
  createSession,
  createTestProduct,
  setupTestDatabase,
  type Session,
} from '../helpers/db.js';

const enabled = process.env.HAS_TEST_DATABASE === 'true';
const app = createApp();
const api = (path: string) => `/api/v1${path}`;

// Smallest valid PNG (1×1 transparent pixel).
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

describe.skipIf(!enabled)('product images', () => {
  let hq: string;
  let admin: Session;
  let cashier: Session;

  beforeAll(async () => {
    ({ mainBranchId: hq } = await setupTestDatabase());
    admin = await createSession(app, { role: 'ADMIN', hasAllBranchAccess: true });
    cashier = await createSession(app, { role: 'CASHIER', branchIds: [hq] });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const upload = (session: Session, body: Buffer, type = 'image/png') =>
    request(app)
      .post(api('/uploads/product-images'))
      .set(session.auth)
      .set('Content-Type', type)
      .send(body);

  it('stores an image, serves it publicly and saves it on a product', async () => {
    const res = await upload(admin, PNG);
    expect(res.status).toBe(201);
    const { url } = res.body.data as { url: string };
    expect(url).toMatch(/^\/uploads\/products\/[0-9a-f-]{36}\.png$/);

    const file = await request(app).get(api(url));
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('image/png');
    expect(file.headers['cache-control']).toContain('immutable');

    const product = await createTestProduct();
    const patched = await request(app)
      .patch(api(`/products/${product.id}`))
      .set(admin.auth)
      .send({ imageUrl: url });
    expect(patched.status).toBe(200);
    expect(patched.body.data.imageUrl).toBe(url);
  });

  it('rejects non-images, disguised files, other paths and users without product rights', async () => {
    const text = await upload(admin, Buffer.from('<script>alert(1)</script>'), 'image/png');
    expect(text.status).toBe(422);
    expect(text.body.error.code).toBe('UNSUPPORTED_IMAGE');

    expect((await upload(cashier, PNG)).status).toBe(403);
    expect((await request(app).post(api('/uploads/product-images')).send(PNG)).status).toBe(401);

    const product = await createTestProduct();
    for (const imageUrl of ['/uploads/../.env', '/uploads/products/x.svg', 'javascript:alert(1)']) {
      const res = await request(app)
        .patch(api(`/products/${product.id}`))
        .set(admin.auth)
        .send({ imageUrl });
      expect(res.status, imageUrl).toBe(422);
    }
  });

  it('maintenance removes day-old images no product uses', async () => {
    const used = (await upload(admin, PNG)).body.data.url as string;
    const unused = (await upload(admin, PNG)).body.data.url as string;
    const fresh = (await upload(admin, PNG)).body.data.url as string;
    const product = await createTestProduct();
    await prisma.product.update({ where: { id: product.id }, data: { imageUrl: used } });

    const old = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    for (const url of [used, unused]) {
      await utimes(join(UPLOADS_DIR, url.replace('/uploads/', '')), old, old);
    }
    const result = await runMaintenance();
    expect(result.images).toBe(1);

    expect((await request(app).get(api(used))).status).toBe(200);
    expect((await request(app).get(api(unused))).status).toBe(404);
    expect((await request(app).get(api(fresh))).status).toBe(200);
  });
});

describe.skipIf(!enabled)('fuzzy search', () => {
  let admin: Session;
  let hq: string;

  beforeAll(async () => {
    ({ mainBranchId: hq } = await setupTestDatabase());
    admin = await createSession(app, { role: 'ADMIN', hasAllBranchAccess: true });
    await createTestProduct({ name: 'Granulated Sugar 1kg' });
    await createTestProduct({ name: 'Fresh Milk 1L' });
    await createTestProduct({ name: 'White Teff (per kg)' });
  });

  const names = async (search: string) => {
    const res = await request(app).get(api('/products')).query({ search }).set(admin.auth);
    expect(res.status).toBe(200);
    return (res.body.data as Array<{ name: string }>).map((p) => p.name);
  };

  it('finds products despite typos', async () => {
    expect(await names('suger')).toContain('Granulated Sugar 1kg');
    expect(await names('milkk')).toContain('Fresh Milk 1L');
    expect(await names('whte tef')).toContain('White Teff (per kg)');
  });

  it('keeps exact matches and ignores unrelated products', async () => {
    expect(await names('Milk')).toEqual(['Fresh Milk 1L']);
    expect(await names('xyzzy')).toEqual([]);
  });

  it('works in the inventory list and other lists', async () => {
    const inv = await request(app)
      .get(api('/inventory'))
      .query({ search: 'suger', branchId: hq })
      .set(admin.auth);
    expect(inv.status).toBe(200);
    expect(JSON.stringify(inv.body.data)).toContain('Granulated Sugar 1kg');

    await prisma.supplier.create({ data: { name: 'Awash Beverages', code: 'SUP-FZ1' } });
    const sup = await request(app).get(api('/suppliers')).query({ search: 'awsh' }).set(admin.auth);
    expect(sup.status).toBe(200);
    expect(sup.body.data.map((s: { name: string }) => s.name)).toContain('Awash Beverages');
  });
});

import type { Express } from 'express';
import request from 'supertest';
import { seedRbac } from '../../prisma/seeds/rbac.seed.js';
import { seedReferenceData } from '../../prisma/seeds/reference.seed.js';
import { prisma } from '../../src/config/database.js';
import type { SystemRoleName } from '../../src/constants/permissions.js';
import { hashPassword } from '../../src/utils/password.js';
import { TEST_SUFFIX } from '../testDatabase.js';

export const DEFAULT_PASSWORD = 'Passw0rd!123';

/** Empties every application table (keeps migration history). */
export async function resetDatabase(): Promise<void> {
  // Last line of defence: never empty a database that isn't a test database.
  const rows = await prisma.$queryRaw<Array<{ name: string }>>`SELECT current_database() AS name`;
  const name = rows[0]?.name ?? '';
  if (!name.endsWith(TEST_SUFFIX)) {
    throw new Error(`Refusing to empty "${name}": test databases must end with "${TEST_SUFFIX}"`);
  }
  const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (!tables.length) return;
  const list = tables.map((t) => `"public"."${t.tablename}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
}

/** Fresh database with roles, permissions and reference data. */
export async function setupTestDatabase(): Promise<{ mainBranchId: string }> {
  await resetDatabase();
  await seedRbac(prisma);
  return seedReferenceData(prisma);
}

let counter = 0;

export interface TestUserOptions {
  role: SystemRoleName | string;
  email?: string;
  password?: string;
  branchIds?: string[];
  hasAllBranchAccess?: boolean;
  mustChangePassword?: boolean;
  isActive?: boolean;
}

export async function createTestUser(options: TestUserOptions) {
  counter += 1;
  const role = await prisma.role.findUniqueOrThrow({ where: { name: options.role } });
  const password = options.password ?? DEFAULT_PASSWORD;
  const branchIds = options.branchIds ?? [];
  const user = await prisma.user.create({
    data: {
      firstName: 'Test',
      lastName: `${options.role} ${counter}`,
      email: options.email ?? `user${counter}.${Date.now()}@example.test`,
      passwordHash: await hashPassword(password),
      roleId: role.id,
      hasAllBranchAccess: options.hasAllBranchAccess ?? false,
      mustChangePassword: options.mustChangePassword ?? false,
      isActive: options.isActive ?? true,
      defaultBranchId: branchIds[0] ?? null,
      branches: { create: branchIds.map((branchId) => ({ branchId })) },
    },
  });
  return { user, password };
}

export interface Session {
  accessToken: string;
  refreshToken: string;
  auth: { Authorization: string };
}

export async function login(app: Express, identifier: string, password: string): Promise<Session> {
  const res = await request(app).post('/api/v1/auth/login').send({ identifier, password });
  if (res.status !== 200) {
    throw new Error(`Login failed for ${identifier}: ${res.status} ${JSON.stringify(res.body)}`);
  }
  const { accessToken, refreshToken } = res.body.data as {
    accessToken: string;
    refreshToken: string;
  };
  return { accessToken, refreshToken, auth: { Authorization: `Bearer ${accessToken}` } };
}

/** Creates a user and logs them in. */
export async function createSession(app: Express, options: TestUserOptions) {
  const { user, password } = await createTestUser(options);
  const session = await login(app, user.email, password);
  return { user, password, ...session };
}

let productCounter = 0;

/** Creates a product directly in the database (inventory tests). */
export async function createTestProduct(
  options: {
    name?: string;
    unit?: 'pcs' | 'kg';
    trackBatches?: boolean;
    trackExpiry?: boolean;
    sellingPrice?: string;
    minStockLevel?: string;
  } = {},
) {
  productCounter += 1;
  const unit = await prisma.unit.findFirstOrThrow({
    where: { abbreviation: options.unit ?? 'pcs' },
  });
  const category =
    (await prisma.category.findFirst({ where: { slug: 'test-category' } })) ??
    (await prisma.category.create({ data: { name: 'Test category', slug: 'test-category' } }));
  const trackExpiry = options.trackExpiry ?? false;
  return prisma.product.create({
    data: {
      name: options.name ?? `Test product ${productCounter}`,
      sku: `TP-${Date.now()}-${productCounter}`,
      categoryId: category.id,
      unitId: unit.id,
      sellingPrice: options.sellingPrice ?? '50.00',
      minStockLevel: options.minStockLevel ?? '0',
      trackExpiry,
      trackBatches: trackExpiry || (options.trackBatches ?? false),
    },
  });
}

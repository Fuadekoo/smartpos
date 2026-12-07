/**
 * Runs against a real PostgreSQL database (the "<name>_test" database) with migrations
 * applied. Verifies the integrity guarantees that application code relies on.
 * Every test runs inside a transaction that is rolled back, leaving no data.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { prisma, type TxClient } from '../../src/config/database.js';
import { documentSequenceRepository } from '../../src/repositories/documentSequence.repository.js';
import { translatePrismaError } from '../../src/utils/prismaErrors.js';

const enabled = process.env.HAS_TEST_DATABASE === 'true';

class Rollback extends Error {}

/** Runs `fn` in a transaction and always rolls it back. */
async function inRollback(fn: (tx: TxClient) => Promise<void>): Promise<void> {
  try {
    await prisma.$transaction(async (tx) => {
      await fn(tx);
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
}

async function seedMinimal(tx: TxClient) {
  const role = await tx.role.create({ data: { name: `R_${Date.now()}`, displayName: 'Test' } });
  const user = await tx.user.create({
    data: {
      firstName: 'Test',
      lastName: 'User',
      email: `t${Date.now()}@example.test`,
      passwordHash: 'x',
      roleId: role.id,
    },
  });
  const branch = await tx.branch.create({ data: { code: `B${Date.now()}`, name: 'Test branch' } });
  const category = await tx.category.create({
    data: { name: 'Cat', slug: `cat-${Date.now()}` },
  });
  const unit = await tx.unit.create({
    data: { name: `Piece${Date.now()}`, abbreviation: `p${Date.now()}` },
  });
  const product = await tx.product.create({
    data: {
      name: 'Milk 1L',
      sku: `SKU-${Date.now()}`,
      categoryId: category.id,
      unitId: unit.id,
      sellingPrice: '45.00',
      purchasePrice: '38.5000',
    },
  });
  return { user, branch, product };
}

async function expectDbError(promise: Promise<unknown>, code: string) {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error, 'expected the database to reject the write').toBeDefined();
  expect(translatePrismaError(error)?.code).toBe(code);
}

describe.skipIf(!enabled)('database integrity (PostgreSQL)', () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('connects and has all migrations applied', async () => {
    const rows = await prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*)::bigint AS count FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'stock_movements'`;
    expect(Number(rows[0]?.count)).toBe(1);
  });

  it('stores money as exact decimals', async () => {
    await inRollback(async (tx) => {
      const { product } = await seedMinimal(tx);
      const found = await tx.product.findUniqueOrThrow({ where: { id: product.id } });
      expect(found.sellingPrice.toFixed(2)).toBe('45.00');
      expect(found.purchasePrice.toFixed(4)).toBe('38.5000');
    });
  });

  it('rejects negative inventory (oversell protection)', async () => {
    await inRollback(async (tx) => {
      const { branch, product } = await seedMinimal(tx);
      await tx.inventory.create({
        data: { branchId: branch.id, productId: product.id, quantity: '2' },
      });
      await tx.$executeRaw`SAVEPOINT before_oversell`;
      await expectDbError(
        tx.inventory.update({
          where: { branchId_productId: { branchId: branch.id, productId: product.id } },
          data: { quantity: { decrement: '3' } },
        }),
        'INSUFFICIENT_STOCK',
      );
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT before_oversell`;
    });
  });

  it('rejects inconsistent stock movement arithmetic', async () => {
    await inRollback(async (tx) => {
      const { branch, product, user } = await seedMinimal(tx);
      await tx.$executeRaw`SAVEPOINT before_bad_movement`;
      await expectDbError(
        tx.stockMovement.create({
          data: {
            branchId: branch.id,
            productId: product.id,
            type: 'ADJUSTMENT_IN',
            quantityChange: '5',
            quantityBefore: '0',
            quantityAfter: '4', // should be 5
            unitCost: '1',
            totalCost: '5',
            referenceType: 'STOCK_ADJUSTMENT',
            performedById: user.id,
          },
        }),
        'CONSTRAINT_VIOLATION',
      );
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT before_bad_movement`;
    });
  });

  it('allows only one open shift per cash register', async () => {
    await inRollback(async (tx) => {
      const { branch, user } = await seedMinimal(tx);
      const register = await tx.cashRegister.create({
        data: { branchId: branch.id, code: 'R1', name: 'Till 1' },
      });
      const user2 = await tx.user.create({
        data: {
          firstName: 'Second',
          lastName: 'Cashier',
          email: `c2${Date.now()}@example.test`,
          passwordHash: 'x',
          roleId: user.roleId,
        },
      });
      await tx.cashShift.create({
        data: {
          shiftNumber: `S-${Date.now()}-1`,
          cashRegisterId: register.id,
          branchId: branch.id,
          cashierId: user.id,
          openingBalance: '500.00',
        },
      });
      await tx.$executeRaw`SAVEPOINT before_second_shift`;
      await expectDbError(
        tx.cashShift.create({
          data: {
            shiftNumber: `S-${Date.now()}-2`,
            cashRegisterId: register.id,
            branchId: branch.id,
            cashierId: user2.id,
            openingBalance: '100.00',
          },
        }),
        'SHIFT_ALREADY_OPEN',
      );
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT before_second_shift`;
    });
  });

  it('maps duplicate SKUs to a 409 conflict', async () => {
    await inRollback(async (tx) => {
      const { product } = await seedMinimal(tx);
      await tx.$executeRaw`SAVEPOINT before_dup`;
      const error = await tx.product
        .create({
          data: {
            name: 'Duplicate',
            sku: product.sku,
            categoryId: product.categoryId,
            unitId: product.unitId,
            sellingPrice: '1',
          },
        })
        .catch((e: unknown) => e);
      expect(translatePrismaError(error)?.statusCode).toBe(409);
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT before_dup`;
    });
  });

  it('allocates unique sequential document numbers under concurrency', async () => {
    const scope = `TEST:${Date.now()}`;
    try {
      const numbers = await Promise.all(
        Array.from({ length: 20 }, () =>
          documentSequenceRepository.next(prisma, { scope, prefix: 'INV-', padding: 4 }),
        ),
      );
      expect(new Set(numbers).size).toBe(20);
      expect([...numbers].sort()).toEqual(
        Array.from({ length: 20 }, (_, i) => `INV-${String(i + 1).padStart(4, '0')}`),
      );
    } finally {
      await prisma.documentSequence.deleteMany({ where: { scope } });
    }
  });
});

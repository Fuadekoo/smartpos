import { describe, expect, it } from 'vitest';
import { Prisma } from '../../src/generated/prisma/client.js';
import { translatePrismaError } from '../../src/utils/prismaErrors.js';
import { isRetryableTransactionError } from '../../src/utils/transaction.js';

function known(code: string, meta?: Record<string, unknown>) {
  return new Prisma.PrismaClientKnownRequestError('db error', {
    code,
    clientVersion: 'test',
    ...(meta ? { meta } : {}),
  });
}

describe('translatePrismaError', () => {
  it('maps unique violations to 409 with the conflicting fields', () => {
    const error = translatePrismaError(known('P2002', { target: ['sku'] }));
    expect(error?.statusCode).toBe(409);
    expect(error?.message).toBe('A record with this sku already exists');
    expect(error?.details).toEqual({ fields: ['sku'] });
  });

  it('maps record-not-found and foreign key errors', () => {
    expect(translatePrismaError(known('P2025'))?.statusCode).toBe(404);
    expect(translatePrismaError(known('P2003'))?.code).toBe('RELATED_RECORD_CONSTRAINT');
  });

  it('maps the stock CHECK constraint to a clear business error', () => {
    const error = translatePrismaError(
      Object.assign(
        new Error(
          'new row for relation "inventories" violates check constraint "inventories_quantity_non_negative"',
        ),
        { code: '23514' },
      ),
    );
    expect(error?.code).toBe('INSUFFICIENT_STOCK');
    expect(error?.statusCode).toBe(422);
  });

  it('maps the one-open-shift index to SHIFT_ALREADY_OPEN', () => {
    const error = translatePrismaError(
      Object.assign(new Error('duplicate key value violates "cash_shifts_one_open_per_register"'), {
        code: '23505',
      }),
    );
    expect(error?.code).toBe('SHIFT_ALREADY_OPEN');
  });

  it('ignores unrelated errors', () => {
    expect(translatePrismaError(new Error('boom'))).toBeUndefined();
    expect(translatePrismaError('string')).toBeUndefined();
  });
});

describe('isRetryableTransactionError', () => {
  it('retries serialization failures and deadlocks only', () => {
    expect(isRetryableTransactionError(known('P2034'))).toBe(true);
    expect(isRetryableTransactionError(Object.assign(new Error('x'), { code: '40001' }))).toBe(
      true,
    );
    expect(isRetryableTransactionError(Object.assign(new Error('x'), { code: '40P01' }))).toBe(
      true,
    );
    expect(isRetryableTransactionError(known('P2002'))).toBe(false);
    expect(isRetryableTransactionError(new Error('x'))).toBe(false);
  });
});

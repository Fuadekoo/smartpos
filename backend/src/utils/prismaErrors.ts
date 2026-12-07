import { Prisma } from '../generated/prisma/client.js';
import { AppError } from './AppError.js';
import { extractPgCode } from './transaction.js';

/** Human-friendly names for constraint-backed rules, keyed by constraint name fragment. */
const CONSTRAINT_MESSAGES: Array<[string, string, string]> = [
  [
    'inventories_quantity_non_negative',
    'INSUFFICIENT_STOCK',
    'Insufficient stock for this operation',
  ],
  [
    'stock_batches_remaining_non_negative',
    'INSUFFICIENT_STOCK',
    'Insufficient batch stock for this operation',
  ],
  [
    'stock_movements_after_non_negative',
    'INSUFFICIENT_STOCK',
    'Insufficient stock for this operation',
  ],
  [
    'cash_shifts_one_open_per_register',
    'SHIFT_ALREADY_OPEN',
    'This cash register already has an open shift',
  ],
  [
    'cash_shifts_one_open_per_cashier',
    'SHIFT_ALREADY_OPEN',
    'This cashier already has an open shift',
  ],
  [
    'sale_items_valid',
    'INVALID_RETURN_QUANTITY',
    'Returned quantity cannot exceed the sold quantity',
  ],
];

function messageFromConstraint(text: string): AppError | undefined {
  for (const [fragment, code, message] of CONSTRAINT_MESSAGES) {
    if (text.includes(fragment)) return AppError.unprocessable(code, message);
  }
  return undefined;
}

function targetFields(meta: Record<string, unknown> | undefined): string[] {
  const target =
    meta?.target ??
    (meta?.driverAdapterError as { cause?: { constraint?: { fields?: unknown } } } | undefined)
      ?.cause?.constraint?.fields;
  if (Array.isArray(target)) return target.map(String);
  if (typeof target === 'string') return [target];
  return [];
}

/**
 * Maps Prisma / PostgreSQL errors to AppErrors. Registered with the central
 * error handler at startup, so services can simply let these errors bubble up.
 * Raw database messages are never sent to clients.
 */
export function translatePrismaError(error: unknown): AppError | undefined {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    // Named business constraints (e.g. one open shift per register) take precedence
    // over the generic mapping for their error code.
    const named = messageFromConstraint(`${error.message} ${JSON.stringify(error.meta ?? {})}`);
    if (named) return named;
    switch (error.code) {
      case 'P2002': {
        const fields = targetFields(error.meta);
        const label = fields.length ? fields.join(', ') : 'field';
        return AppError.conflict(`A record with this ${label} already exists`, { fields });
      }
      case 'P2025':
        return AppError.notFound('Record');
      case 'P2003':
        return AppError.unprocessable(
          'RELATED_RECORD_CONSTRAINT',
          'Operation violates a relationship with another record (it may be in use or missing)',
        );
      case 'P2034':
        return new AppError(
          409,
          'TRANSACTION_CONFLICT',
          'Concurrent update detected, please retry',
        );
      default:
        break;
    }
  }

  const pgCode = extractPgCode(error);
  if (pgCode) {
    const text = error instanceof Error ? error.message : '';
    const known = messageFromConstraint(text);
    if (known) return known;
    switch (pgCode) {
      case '23505':
        return AppError.conflict('A record with these values already exists');
      case '23514':
        return AppError.unprocessable(
          'CONSTRAINT_VIOLATION',
          'The operation violates a data integrity rule',
        );
      case '23503':
        return AppError.unprocessable(
          'RELATED_RECORD_CONSTRAINT',
          'Related record is missing or in use',
        );
      case '40001':
      case '40P01':
        return new AppError(
          409,
          'TRANSACTION_CONFLICT',
          'Concurrent update detected, please retry',
        );
      default:
        break;
    }
  }

  if (error instanceof Error && error.message) {
    const known = messageFromConstraint(error.message);
    if (known) return known;
  }

  if (error instanceof Prisma.PrismaClientValidationError) {
    // A bug in our query construction, not a client mistake: keep it a 500 but hide details.
    return undefined;
  }
  if (error instanceof Prisma.PrismaClientInitializationError) {
    return AppError.serviceUnavailable('Database is unavailable');
  }
  return undefined;
}

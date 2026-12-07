/**
 * Cash registers and cashier shifts.
 * A shift opens with a counted float, every movement of physical cash is a
 * CashTransaction with a running balance, and at close the counted cash is
 * compared with the expected balance to give the over/short difference.
 */
import { PERMISSIONS } from '../constants/permissions.js';
import { Prisma } from '../generated/prisma/client.js';
import { branchRepository } from '../repositories/branch.repository.js';
import {
  cashRegisterRepository,
  type RegisterRecord,
  type ShiftRecord,
} from '../repositories/cashRegister.repository.js';
import { cashShiftRepository } from '../repositories/cashShift.repository.js';
import type { AuthUser, RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { assertBranchAccess, branchScope, resolveBranchId } from '../utils/branchAccess.js';
import { formatMoney, roundMoney, toDecimal, ZERO } from '../utils/decimal.js';
import { buildPaginationMeta, toSkipTake } from '../utils/pagination.js';
import { withTransaction } from '../utils/transaction.js';
import type {
  CashMovementInput,
  CloseShiftInput,
  CreateRegisterInput,
  ListShiftsQuery,
  OpenShiftInput,
  UpdateRegisterInput,
} from '../validators/cashRegister.validator.js';
import { AUDIT_ACTIONS, auditService } from './audit.service.js';
import { cashDrawerService } from './cashDrawer.service.js';
import { nextDocumentNumber } from './documentNumber.service.js';
import { supervisorAuthService } from './supervisorAuth.service.js';

const TX = { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeoutMs: 30_000 };
const name = (p: { id: string; firstName: string; lastName: string } | null) =>
  p ? { id: p.id, name: `${p.firstName} ${p.lastName}` } : null;

const canManageShifts = (actor: AuthUser) =>
  actor.isAdmin || actor.permissions.has(PERMISSIONS.CASH_SHIFTS_MANAGE);

export function toRegisterDto(r: RegisterRecord) {
  const open = r.shifts[0];
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    description: r.description,
    isActive: r.isActive,
    branch: r.branch,
    openShift: open
      ? {
          id: open.id,
          shiftNumber: open.shiftNumber,
          cashier: name(open.cashier)!,
          openedAt: open.openedAt,
        }
      : null,
  };
}

function toShiftSummary(s: ShiftRecord) {
  return {
    id: s.id,
    shiftNumber: s.shiftNumber,
    status: s.status,
    register: s.cashRegister,
    branch: s.branch,
    cashier: name(s.cashier)!,
    openingBalance: formatMoney(s.openingBalance),
    expectedCash: s.expectedCash ? formatMoney(s.expectedCash) : null,
    actualCash: s.actualCash ? formatMoney(s.actualCash) : null,
    difference: s.difference ? formatMoney(s.difference) : null,
    openedAt: s.openedAt,
    closedAt: s.closedAt,
  };
}

/** Builds the X (live) / Z (closed) shift report. */
async function buildReport(shift: ShiftRecord, includeTransactions: boolean) {
  const [totals, payments, sales, transactions] = await Promise.all([
    cashRegisterRepository.transactionTotals(shift.id),
    cashRegisterRepository.paymentTotals(shift.id),
    cashRegisterRepository.saleTotals(shift.id),
    cashRegisterRepository.transactions(shift.id),
  ]);
  const byType = (type: string) => toDecimal(totals.find((t) => t.type === type)?._sum.amount ?? 0);
  const expectedLive = transactions.length
    ? transactions[transactions.length - 1]!.balanceAfter
    : shift.openingBalance;

  const methods = new Map<string, { received: Prisma.Decimal; refunded: Prisma.Decimal }>();
  for (const p of payments) {
    const row = methods.get(p.method) ?? { received: ZERO, refunded: ZERO };
    const amount = toDecimal(p._sum.amount ?? 0);
    if (p.direction === 'PAYMENT') row.received = row.received.plus(amount);
    else row.refunded = row.refunded.plus(amount);
    methods.set(p.method, row);
  }

  return {
    id: shift.id,
    shiftNumber: shift.shiftNumber,
    status: shift.status,
    register: shift.cashRegister,
    branch: shift.branch,
    cashier: name(shift.cashier)!,
    openedAt: shift.openedAt,
    closedAt: shift.closedAt,
    closedBy: name(shift.closedBy),
    openingNote: shift.openingNote,
    closingNote: shift.closingNote,
    cash: {
      openingBalance: formatMoney(shift.openingBalance),
      cashSales: formatMoney(byType('CASH_SALE')),
      cashRefunds: formatMoney(byType('CASH_REFUND')),
      cashIn: formatMoney(byType('CASH_IN')),
      cashOut: formatMoney(byType('CASH_OUT')),
      customerPayments: formatMoney(byType('CUSTOMER_PAYMENT')),
      supplierPayments: formatMoney(byType('SUPPLIER_PAYMENT')),
      expenses: formatMoney(byType('EXPENSE')),
      expectedCash: formatMoney(shift.expectedCash ?? expectedLive),
      actualCash: shift.actualCash ? formatMoney(shift.actualCash) : null,
      difference: shift.difference ? formatMoney(shift.difference) : null,
    },
    sales: {
      completed: sales.completed,
      cancelled: sales.cancelled,
      grossSales: formatMoney(sales.gross ?? ZERO),
      refunds: formatMoney(sales.refunded ?? ZERO),
    },
    paymentsByMethod: [...methods.entries()].map(([method, v]) => ({
      method,
      received: formatMoney(v.received),
      refunded: formatMoney(v.refunded),
      net: formatMoney(v.received.minus(v.refunded)),
    })),
    ...(includeTransactions
      ? {
          transactions: transactions.map((t) => ({
            type: t.type,
            amount: formatMoney(t.amount),
            balanceAfter: formatMoney(t.balanceAfter),
            reason: t.reason,
            createdAt: t.createdAt,
          })),
        }
      : {}),
  };
}

async function loadShift(id: string, actor: AuthUser): Promise<ShiftRecord> {
  const shift = await cashRegisterRepository.findShift(id);
  if (!shift) throw AppError.notFound('Cash shift');
  assertBranchAccess(actor, shift.branchId);
  if (shift.cashierId !== actor.id && !canManageShifts(actor))
    throw AppError.notFound('Cash shift');
  return shift;
}

export const cashRegisterService = {
  // --- Registers -----------------------------------------------------------------
  async listRegisters(
    filter: { branchId?: string | undefined; isActive?: boolean | undefined },
    actor: AuthUser,
  ) {
    const where: Prisma.CashRegisterWhereInput = {};
    const scope = branchScope(actor, filter.branchId);
    if (scope) where.branchId = scope;
    if (filter.isActive !== undefined) where.isActive = filter.isActive;
    return (await cashRegisterRepository.list(where)).map(toRegisterDto);
  },

  async createRegister(input: CreateRegisterInput, actor: AuthUser, ctx: RequestContext) {
    const branchId = resolveBranchId(actor, input.branchId);
    const branch = await branchRepository.findBasic(branchId);
    if (!branch?.isActive)
      throw AppError.unprocessable('BRANCH_INACTIVE', 'Branch does not exist or is inactive');
    const register = await cashRegisterRepository.create({
      branchId,
      code: input.code,
      name: input.name,
      description: input.description ?? null,
    });
    await auditService.recordSafely(ctx, {
      action: AUDIT_ACTIONS.CASH_REGISTER_CREATED,
      entityType: 'CashRegister',
      entityId: register.id,
      branchId,
      newValues: { code: input.code, name: input.name },
    });
    return toRegisterDto(register);
  },

  async updateRegister(
    id: string,
    input: UpdateRegisterInput,
    actor: AuthUser,
    ctx: RequestContext,
  ) {
    const register = await cashRegisterRepository.findById(id);
    if (!register) throw AppError.notFound('Cash register');
    assertBranchAccess(actor, register.branchId);
    if (input.isActive === false && register.shifts.length) {
      throw AppError.unprocessable(
        'SHIFT_OPEN',
        'Close the open shift before deactivating this register',
      );
    }
    const data: Prisma.CashRegisterUncheckedUpdateInput = {};
    if (input.name !== undefined) data.name = input.name;
    if (input.description !== undefined) data.description = input.description;
    if (input.isActive !== undefined) data.isActive = input.isActive;
    const updated = await cashRegisterRepository.update(id, data);
    await auditService.recordSafely(ctx, {
      action: AUDIT_ACTIONS.CASH_REGISTER_UPDATED,
      entityType: 'CashRegister',
      entityId: id,
      branchId: register.branchId,
      newValues: { name: updated.name, isActive: updated.isActive },
    });
    return toRegisterDto(updated);
  },

  // --- Shifts --------------------------------------------------------------------
  async openShift(input: OpenShiftInput, actor: AuthUser, ctx: RequestContext) {
    const register = await cashRegisterRepository.findById(input.cashRegisterId);
    if (!register) throw AppError.notFound('Cash register');
    assertBranchAccess(actor, register.branchId);
    if (!register.isActive)
      throw AppError.unprocessable('REGISTER_INACTIVE', 'This cash register is inactive');
    if (register.shifts.length) {
      throw AppError.unprocessable(
        'SHIFT_ALREADY_OPEN',
        'This cash register already has an open shift',
        {
          shiftNumber: register.shifts[0]!.shiftNumber,
        },
      );
    }
    const mine = await cashRegisterRepository.findOpenShiftForUser(actor.id);
    if (mine) {
      throw AppError.unprocessable('SHIFT_ALREADY_OPEN', 'You already have an open shift', {
        shiftNumber: mine.shiftNumber,
      });
    }

    const id = await withTransaction(async (tx) => {
      const shiftNumber = await nextDocumentNumber(tx, 'CASH_SHIFT', register.branch.code);
      const opening = roundMoney(input.openingBalance);
      // The partial unique indexes still guarantee one open shift per register/cashier under races.
      const shift = await cashRegisterRepository.createShift(
        {
          shiftNumber,
          cashRegisterId: register.id,
          branchId: register.branchId,
          cashierId: actor.id,
          openingBalance: opening,
          openingNote: input.note ?? null,
        },
        tx,
      );
      if (opening.greaterThan(0)) {
        // Recorded for the audit trail; the running balance starts at the float.
        await cashShiftRepository.createTransaction(
          {
            cashShiftId: shift.id,
            type: 'OPENING_FLOAT',
            amount: opening,
            balanceAfter: opening,
            createdById: actor.id,
            reason: 'Opening float',
          },
          tx,
        );
      }
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.SHIFT_OPENED,
        entityType: 'CashShift',
        entityId: shift.id,
        branchId: register.branchId,
        metadata: { shiftNumber, register: register.code, openingBalance: opening.toFixed(2) },
      });
      return shift.id;
    }, TX);
    return buildReport((await cashRegisterRepository.findShift(id))!, false);
  },

  async currentShift(actor: AuthUser) {
    const shift = await cashRegisterRepository.findOpenShiftForUser(actor.id);
    return shift ? buildReport(shift, false) : null;
  },

  async listShifts(query: ListShiftsQuery, actor: AuthUser) {
    const where: Prisma.CashShiftWhereInput = {};
    const scope = branchScope(actor, query.branchId);
    if (scope) where.branchId = scope;
    if (!canManageShifts(actor)) where.cashierId = actor.id;
    else if (query.cashierId) where.cashierId = query.cashierId;
    if (query.cashRegisterId) where.cashRegisterId = query.cashRegisterId;
    if (query.status) where.status = query.status;
    if (query.from || query.to)
      where.openedAt = {
        ...(query.from ? { gte: query.from } : {}),
        ...(query.to ? { lte: query.to } : {}),
      };
    const { items, total } = await cashRegisterRepository.listShifts({
      where,
      ...toSkipTake(query),
      sortOrder: query.sortOrder,
    });
    return { items: items.map(toShiftSummary), pagination: buildPaginationMeta(query, total) };
  },

  async report(id: string, includeTransactions: boolean, actor: AuthUser) {
    return buildReport(await loadShift(id, actor), includeTransactions);
  },

  /** Cash additions and withdrawals need cash_shifts:manage or a supervisor's credentials. */
  async cashMovement(id: string, input: CashMovementInput, actor: AuthUser, ctx: RequestContext) {
    const shift = await loadShift(id, actor);
    const authorizedById = await supervisorAuthService.authorize(
      actor,
      PERMISSIONS.CASH_SHIFTS_MANAGE,
      shift.branchId,
      input.authorization,
      ctx,
      input.type,
    );
    await withTransaction(async (tx) => {
      await cashDrawerService.record(tx, {
        cashShiftId: id,
        type: input.type,
        amount: input.amount,
        reason: input.reason,
        referenceType: 'CASH_MOVEMENT',
        createdById: actor.id,
      });
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.CASH_MOVEMENT,
        entityType: 'CashShift',
        entityId: id,
        branchId: shift.branchId,
        metadata: {
          type: input.type,
          amount: roundMoney(input.amount).toFixed(2),
          reason: input.reason,
          authorizedById,
        },
      });
    }, TX);
    return buildReport((await cashRegisterRepository.findShift(id))!, true);
  },

  /** Closes a shift: the cashier counts the drawer; the difference is over (+) or short (−). */
  async closeShift(id: string, input: CloseShiftInput, actor: AuthUser, ctx: RequestContext) {
    const shift = await loadShift(id, actor);
    if (shift.cashierId !== actor.id && !canManageShifts(actor)) {
      throw AppError.forbidden('Only the shift cashier or a supervisor can close this shift');
    }
    await withTransaction(async (tx) => {
      const locked = await cashShiftRepository.lock(tx, id);
      if (!locked || locked.status !== 'OPEN')
        throw AppError.unprocessable('SHIFT_CLOSED', 'The shift is already closed');
      const last = await cashShiftRepository.lastTransaction(id, tx);
      const expected = toDecimal(last?.balanceAfter ?? locked.openingBalance);
      const actual = roundMoney(input.actualCash);
      const difference = actual.minus(expected);
      await cashRegisterRepository.updateShift(
        id,
        {
          status: 'CLOSED',
          expectedCash: expected,
          actualCash: actual,
          difference,
          closingNote: input.note ?? null,
          closedAt: new Date(),
          closedById: actor.id,
        },
        tx,
      );
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.SHIFT_CLOSED,
        entityType: 'CashShift',
        entityId: id,
        branchId: shift.branchId,
        metadata: {
          shiftNumber: shift.shiftNumber,
          expected: expected.toFixed(2),
          actual: actual.toFixed(2),
          difference: difference.toFixed(2),
        },
      });
    }, TX);
    return buildReport((await cashRegisterRepository.findShift(id))!, true);
  },
};

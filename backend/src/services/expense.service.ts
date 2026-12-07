import { fuzzyWhere } from '../utils/fuzzySearch.js';
/**
 * Operating expenses (rent, utilities, salaries, transport, maintenance...).
 * Expenses are never deleted: mistakes are voided with a reason, and cash
 * taken from a drawer is put back when the shift is still open.
 */
import { randomUUID } from 'node:crypto';
import { Prisma } from '../generated/prisma/client.js';
import { branchRepository } from '../repositories/branch.repository.js';
import { cashShiftRepository } from '../repositories/cashShift.repository.js';
import {
  expenseCategoryRepository,
  expenseRepository,
  type ExpenseRecord,
} from '../repositories/expense.repository.js';
import type { AuthUser, RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { assertBranchAccess, branchScope, resolveBranchId } from '../utils/branchAccess.js';
import { formatMoney, roundMoney, ZERO } from '../utils/decimal.js';
import { buildPaginationMeta, toSkipTake } from '../utils/pagination.js';
import { formatDateOnly, toDateOnly } from '../utils/time.js';
import { withTransaction } from '../utils/transaction.js';
import type {
  CreateExpenseCategoryInput,
  CreateExpenseInput,
  ListExpensesQuery,
  UpdateExpenseCategoryInput,
  UpdateExpenseInput,
} from '../validators/expense.validator.js';
import { AUDIT_ACTIONS, auditService } from './audit.service.js';
import { cashDrawerService } from './cashDrawer.service.js';
import { nextDocumentNumber } from './documentNumber.service.js';

const TX = { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeoutMs: 30_000 };

export function toExpenseDto(e: ExpenseRecord) {
  return {
    id: e.id,
    expenseNumber: e.expenseNumber,
    branch: e.branch,
    category: e.category,
    amount: formatMoney(e.amount),
    taxAmount: formatMoney(e.taxAmount),
    paymentMethod: e.paymentMethod,
    reference: e.reference,
    payee: e.payee,
    description: e.description,
    expenseDate: formatDateOnly(e.expenseDate)!,
    receiptUrl: e.receiptUrl,
    paidFromCashDrawer: e.cashShiftId !== null,
    isVoided: e.isVoided,
    voidedAt: e.voidedAt,
    voidReason: e.voidReason,
    createdBy: { id: e.createdBy.id, name: `${e.createdBy.firstName} ${e.createdBy.lastName}` },
    createdAt: e.createdAt,
  };
}

async function assertCategory(id: string) {
  const category = await expenseCategoryRepository.findById(id);
  if (!category?.isActive)
    throw AppError.unprocessable(
      'INVALID_CATEGORY',
      'Expense category does not exist or is inactive',
    );
}

export const expenseService = {
  async list(query: ListExpensesQuery, actor: AuthUser) {
    const where: Prisma.ExpenseWhereInput = {};
    const scope = branchScope(actor, query.branchId);
    if (scope) where.branchId = scope;
    if (!query.includeVoided) where.isVoided = false;
    if (query.categoryId) where.categoryId = query.categoryId;
    if (query.paymentMethod) where.paymentMethod = query.paymentMethod;
    if (query.from || query.to) {
      where.expenseDate = {
        ...(query.from ? { gte: toDateOnly(query.from) } : {}),
        ...(query.to ? { lte: toDateOnly(query.to) } : {}),
      };
    }
    if (query.search) {
      where.OR = [
        { expenseNumber: { contains: query.search, mode: 'insensitive' } },
        { description: { contains: query.search, mode: 'insensitive' } },
        { payee: { contains: query.search, mode: 'insensitive' } },
        ...(await fuzzyWhere('expenses', query.search)),
      ];
    }
    const { items, total, sumAmount, sumTax } = await expenseRepository.list({
      where,
      orderBy: [{ [query.sortBy]: query.sortOrder }, { id: 'asc' }],
      ...toSkipTake(query),
    });
    return {
      items: items.map(toExpenseDto),
      pagination: buildPaginationMeta(query, total),
      summary: {
        totalAmount: formatMoney(sumAmount ?? ZERO),
        totalTax: formatMoney(sumTax ?? ZERO),
      },
    };
  },

  async getById(id: string, actor: AuthUser) {
    const expense = await expenseRepository.findById(id);
    if (!expense) throw AppError.notFound('Expense');
    assertBranchAccess(actor, expense.branchId);
    return toExpenseDto(expense);
  },

  async create(input: CreateExpenseInput, actor: AuthUser, ctx: RequestContext) {
    const branchId = resolveBranchId(actor, input.branchId);
    const branch = await branchRepository.findBasic(branchId);
    if (!branch?.isActive)
      throw AppError.unprocessable('BRANCH_INACTIVE', 'Branch does not exist or is inactive');
    await assertCategory(input.categoryId);

    const id = await withTransaction(async (tx) => {
      let shiftId: string | null = null;
      if (input.paidFromCashDrawer) {
        const shift = await cashShiftRepository.findOpenForCashier(actor.id, branchId, tx);
        if (!shift)
          throw AppError.unprocessable(
            'SHIFT_REQUIRED',
            'Open a cash shift to pay from the cash drawer',
          );
        shiftId = shift.id;
      }
      const newId = randomUUID();
      const expenseNumber = await nextDocumentNumber(tx, 'EXPENSE', branch.code);
      await expenseRepository.create(
        {
          id: newId,
          expenseNumber,
          branchId,
          categoryId: input.categoryId,
          amount: roundMoney(input.amount),
          taxAmount: roundMoney(input.taxAmount ?? 0),
          paymentMethod: input.paymentMethod,
          reference: input.reference ?? null,
          payee: input.payee ?? null,
          description: input.description,
          expenseDate: toDateOnly(input.expenseDate),
          receiptUrl: input.receiptUrl ?? null,
          cashShiftId: shiftId,
          createdById: actor.id,
        },
        tx,
      );
      if (shiftId) {
        await cashDrawerService.record(tx, {
          cashShiftId: shiftId,
          type: 'EXPENSE',
          amount: input.amount,
          referenceType: 'EXPENSE',
          referenceId: newId,
          reason: `${expenseNumber}: ${input.description}`.slice(0, 500),
          createdById: actor.id,
        });
      }
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.EXPENSE_CREATED,
        entityType: 'Expense',
        entityId: newId,
        branchId,
        newValues: {
          expenseNumber,
          amount: input.amount,
          categoryId: input.categoryId,
          paymentMethod: input.paymentMethod,
        },
      });
      return newId;
    }, TX);
    return expenseService.getById(id, actor);
  },

  async update(id: string, input: UpdateExpenseInput, actor: AuthUser, ctx: RequestContext) {
    const before = await expenseRepository.findById(id);
    if (!before) throw AppError.notFound('Expense');
    assertBranchAccess(actor, before.branchId);
    if (before.isVoided)
      throw AppError.unprocessable('EXPENSE_VOIDED', 'Voided expenses cannot be edited');
    if (input.categoryId) await assertCategory(input.categoryId);
    const data: Prisma.ExpenseUncheckedUpdateInput = {};
    if (input.categoryId !== undefined) data.categoryId = input.categoryId;
    if (input.reference !== undefined) data.reference = input.reference;
    if (input.payee !== undefined) data.payee = input.payee;
    if (input.description !== undefined) data.description = input.description;
    if (input.expenseDate !== undefined) data.expenseDate = toDateOnly(input.expenseDate);
    if (input.receiptUrl !== undefined) data.receiptUrl = input.receiptUrl;
    const updated = await expenseRepository.update(id, data);
    await auditService.recordSafely(ctx, {
      action: AUDIT_ACTIONS.EXPENSE_UPDATED,
      entityType: 'Expense',
      entityId: id,
      branchId: before.branchId,
      oldValues: {
        categoryId: before.category.id,
        description: before.description,
        expenseDate: formatDateOnly(before.expenseDate),
      },
      newValues: {
        categoryId: updated.category.id,
        description: updated.description,
        expenseDate: formatDateOnly(updated.expenseDate),
      },
    });
    return toExpenseDto(updated);
  },

  async void(id: string, reason: string, actor: AuthUser, ctx: RequestContext) {
    await withTransaction(async (tx) => {
      const locked = await expenseRepository.lock(tx, id);
      if (!locked) throw AppError.notFound('Expense');
      assertBranchAccess(actor, locked.branchId);
      if (locked.isVoided)
        throw AppError.unprocessable('EXPENSE_VOIDED', 'Expense is already voided');
      const expense = (await expenseRepository.findById(id, tx))!;

      let cashReturned = false;
      if (expense.cashShiftId) {
        const shift = await cashShiftRepository.lock(tx, expense.cashShiftId);
        if (shift?.status === 'OPEN') {
          await cashDrawerService.record(tx, {
            cashShiftId: expense.cashShiftId,
            type: 'CASH_IN',
            amount: expense.amount,
            referenceType: 'EXPENSE_VOID',
            referenceId: id,
            reason: `Voided ${expense.expenseNumber}: ${reason}`.slice(0, 500),
            createdById: actor.id,
          });
          cashReturned = true;
        }
      }
      await expenseRepository.update(
        id,
        { isVoided: true, voidedAt: new Date(), voidedById: actor.id, voidReason: reason },
        tx,
      );
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.EXPENSE_VOIDED,
        entityType: 'Expense',
        entityId: id,
        branchId: expense.branchId,
        metadata: {
          expenseNumber: expense.expenseNumber,
          amount: expense.amount.toFixed(2),
          reason,
          cashReturned,
        },
      });
    }, TX);
    return expenseService.getById(id, actor);
  },

  // --- Categories ---------------------------------------------------------------

  async listCategories(filter: { isActive?: boolean | undefined }) {
    return (await expenseCategoryRepository.list(filter)).map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description,
      isActive: c.isActive,
      expenseCount: c._count.expenses,
    }));
  },

  async createCategory(input: CreateExpenseCategoryInput, ctx: RequestContext) {
    const category = await expenseCategoryRepository.create({
      name: input.name,
      description: input.description ?? null,
    });
    await auditService.recordSafely(ctx, {
      action: AUDIT_ACTIONS.CATALOG_CREATED,
      entityType: 'ExpenseCategory',
      entityId: category.id,
      newValues: { name: category.name },
    });
    return category;
  },

  async updateCategory(id: string, input: UpdateExpenseCategoryInput, ctx: RequestContext) {
    if (!(await expenseCategoryRepository.findById(id)))
      throw AppError.notFound('Expense category');
    const data: Prisma.ExpenseCategoryUpdateInput = {};
    if (input.name !== undefined) data.name = input.name;
    if (input.description !== undefined) data.description = input.description;
    if (input.isActive !== undefined) data.isActive = input.isActive;
    const category = await expenseCategoryRepository.update(id, data);
    await auditService.recordSafely(ctx, {
      action: AUDIT_ACTIONS.CATALOG_UPDATED,
      entityType: 'ExpenseCategory',
      entityId: id,
      newValues: { name: category.name, isActive: category.isActive },
    });
    return category;
  },

  async deleteCategory(id: string, ctx: RequestContext) {
    const category = await expenseCategoryRepository.findById(id);
    if (!category) throw AppError.notFound('Expense category');
    if (category._count.expenses > 0)
      throw AppError.conflict('Category has expenses; deactivate it instead');
    await expenseCategoryRepository.delete(id);
    await auditService.recordSafely(ctx, {
      action: AUDIT_ACTIONS.CATALOG_DELETED,
      entityType: 'ExpenseCategory',
      entityId: id,
    });
  },
};

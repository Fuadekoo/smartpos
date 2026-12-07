import { fuzzyWhere } from '../utils/fuzzySearch.js';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '../generated/prisma/client.js';
import { branchRepository } from '../repositories/branch.repository.js';
import { cashShiftRepository } from '../repositories/cashShift.repository.js';
import { documentSequenceRepository } from '../repositories/documentSequence.repository.js';
import { purchaseRepository } from '../repositories/purchase.repository.js';
import {
  supplierRepository,
  type SupplierPaymentRecord,
  type SupplierRecord,
} from '../repositories/supplier.repository.js';
import type { AuthUser, RequestContext } from '../types/auth.js';
import { AppError } from '../utils/AppError.js';
import { assertBranchAccess, resolveBranchId } from '../utils/branchAccess.js';
import { Decimal, formatMoney, roundMoney, sum, toDecimal } from '../utils/decimal.js';
import { buildPaginationMeta, toSkipTake } from '../utils/pagination.js';
import { withTransaction } from '../utils/transaction.js';
import type {
  CreateSupplierInput,
  CreateSupplierPaymentInput,
  ListSupplierPaymentsQuery,
  ListSuppliersQuery,
  UpdateSupplierInput,
} from '../validators/supplier.validator.js';
import { AUDIT_ACTIONS, auditService } from './audit.service.js';
import { cashDrawerService } from './cashDrawer.service.js';
import { nextDocumentNumber } from './documentNumber.service.js';
import { PURCHASE_TX, settlePurchase } from './purchase.service.js';
import { supplierAccountService } from './supplierAccount.service.js';

export function toSupplierDto(s: SupplierRecord) {
  return {
    id: s.id,
    code: s.code,
    name: s.name,
    contactPerson: s.contactPerson,
    phone: s.phone,
    alternatePhone: s.alternatePhone,
    email: s.email,
    address: s.address,
    city: s.city,
    region: s.region,
    country: s.country,
    tinNumber: s.tinNumber,
    vatRegistrationNo: s.vatRegistrationNo,
    paymentTermsDays: s.paymentTermsDays,
    currentBalance: formatMoney(s.currentBalance),
    notes: s.notes,
    isActive: s.isActive,
    purchaseCount: s._count.purchases,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  };
}

export function toSupplierPaymentDto(p: SupplierPaymentRecord) {
  return {
    id: p.id,
    paymentNumber: p.paymentNumber,
    amount: formatMoney(p.amount),
    method: p.method,
    reference: p.reference,
    paidAt: p.paidAt,
    purchase: p.purchase,
    branch: p.branch,
    createdBy: { id: p.createdBy.id, name: `${p.createdBy.firstName} ${p.createdBy.lastName}` },
    note: p.note,
  };
}

const EDITABLE = [
  'name',
  'contactPerson',
  'phone',
  'alternatePhone',
  'email',
  'address',
  'city',
  'region',
  'country',
  'tinNumber',
  'vatRegistrationNo',
  'paymentTermsDays',
  'notes',
  'isActive',
] as const;

async function loadSupplier(id: string): Promise<SupplierRecord> {
  const supplier = await supplierRepository.findById(id);
  if (!supplier) throw AppError.notFound('Supplier');
  return supplier;
}

export const supplierService = {
  async list(query: ListSuppliersQuery) {
    const where: Prisma.SupplierWhereInput = {};
    if (query.isActive !== undefined) where.isActive = query.isActive;
    if (query.hasBalance) where.currentBalance = { gt: 0 };
    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        ...(await fuzzyWhere('suppliers', query.search)),
        { code: { contains: query.search, mode: 'insensitive' } },
        { phone: { contains: query.search } },
        { tinNumber: { contains: query.search } },
      ];
    }
    const { items, total } = await supplierRepository.list({
      where,
      orderBy: [{ [query.sortBy]: query.sortOrder }, { id: 'asc' }],
      ...toSkipTake(query),
    });
    return { items: items.map(toSupplierDto), pagination: buildPaginationMeta(query, total) };
  },

  async getById(id: string) {
    return toSupplierDto(await loadSupplier(id));
  },

  async create(input: CreateSupplierInput, ctx: RequestContext) {
    const id = await withTransaction(async (tx) => {
      let code = input.code;
      if (!code) {
        do {
          code = await documentSequenceRepository.next(tx, {
            scope: 'SUPPLIER_CODE',
            prefix: 'SUP-',
            padding: 6,
          });
        } while (await supplierRepository.codeExists(code, tx));
      }
      const data: Prisma.SupplierUncheckedCreateInput = { code, name: input.name };
      for (const key of EDITABLE) {
        const value = (input as Record<string, unknown>)[key];
        if (value !== undefined) (data as Record<string, unknown>)[key] = value;
      }
      const created = await supplierRepository.create(data, tx);
      if (input.openingBalance && toDecimal(input.openingBalance).greaterThan(0)) {
        await supplierAccountService.increasePayable(tx, created.id, input.openingBalance, {
          entryType: 'OPENING_BALANCE',
          referenceType: 'SUPPLIER',
          referenceId: created.id,
          description: 'Opening balance',
        });
      }
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.SUPPLIER_CREATED,
        entityType: 'Supplier',
        entityId: created.id,
        newValues: { code, name: input.name, openingBalance: input.openingBalance ?? '0' },
      });
      return created.id;
    }, PURCHASE_TX);
    return supplierService.getById(id);
  },

  async update(id: string, input: UpdateSupplierInput, ctx: RequestContext) {
    const before = await loadSupplier(id);
    const data: Prisma.SupplierUncheckedUpdateInput = {};
    for (const key of EDITABLE) {
      const value = (input as Record<string, unknown>)[key];
      if (value !== undefined) (data as Record<string, unknown>)[key] = value;
    }
    const updated = await supplierRepository.update(id, data);
    await auditService.recordSafely(ctx, {
      action: AUDIT_ACTIONS.SUPPLIER_UPDATED,
      entityType: 'Supplier',
      entityId: id,
      oldValues: { name: before.name, isActive: before.isActive, tinNumber: before.tinNumber },
      newValues: { name: updated.name, isActive: updated.isActive, tinNumber: updated.tinNumber },
    });
    return toSupplierDto(updated);
  },

  /** Suppliers with history are archived (kept for statements); unused ones are deleted. */
  async delete(id: string, ctx: RequestContext) {
    const supplier = await loadSupplier(id);
    if (!supplier.currentBalance.isZero()) {
      throw AppError.unprocessable(
        'BALANCE_OUTSTANDING',
        'Settle the supplier balance before deleting',
      );
    }
    const hasHistory = await supplierRepository.hasHistory(id);
    await withTransaction(async (tx) => {
      if (hasHistory)
        await supplierRepository.update(id, { deletedAt: new Date(), isActive: false }, tx);
      else await supplierRepository.hardDelete(id, tx);
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.SUPPLIER_DELETED,
        entityType: 'Supplier',
        entityId: id,
        metadata: { mode: hasHistory ? 'soft' : 'hard' },
      });
    });
    return { mode: hasHistory ? 'soft' : 'hard' };
  },

  /** Account statement with opening balance, running balance and closing balance. */
  async statement(id: string, range: { from?: Date | undefined; to?: Date | undefined }) {
    const supplier = await loadSupplier(id);
    const opening = range.from
      ? toDecimal((await supplierRepository.balanceBefore(id, range.from)) ?? 0)
      : toDecimal(0);
    const entries = await supplierRepository.ledgerEntries(id, range);
    const closing = entries.length ? entries[entries.length - 1]!.balanceAfter : opening;
    return {
      supplier: { id: supplier.id, code: supplier.code, name: supplier.name },
      from: range.from ?? null,
      to: range.to ?? null,
      openingBalance: formatMoney(opening),
      totalDebit: formatMoney(sum(entries.map((e) => e.debit))),
      totalCredit: formatMoney(sum(entries.map((e) => e.credit))),
      closingBalance: formatMoney(closing),
      entries: entries.map((e) => ({
        date: e.createdAt,
        type: e.entryType,
        referenceNo: e.referenceNo,
        description: e.description,
        debit: formatMoney(e.debit),
        credit: formatMoney(e.credit),
        balance: formatMoney(e.balanceAfter),
      })),
    };
  },

  /**
   * Records a payment to a supplier. Optionally applied to one purchase
   * (cannot exceed what is still payable on it). Cash payments are taken from
   * the payer's open cash shift when there is one.
   */
  async createPayment(
    supplierId: string,
    input: CreateSupplierPaymentInput,
    actor: AuthUser,
    ctx: RequestContext,
  ) {
    const supplier = await loadSupplier(supplierId);
    const branchId = resolveBranchId(actor, input.branchId);
    const branch = await branchRepository.findBasic(branchId);
    if (!branch) throw AppError.notFound('Branch');
    const amount = roundMoney(input.amount);

    const paymentId = await withTransaction(async (tx) => {
      if (input.purchaseId) {
        const locked = await purchaseRepository.lock(tx, input.purchaseId);
        if (!locked || locked.supplierId !== supplierId) {
          throw AppError.unprocessable(
            'INVALID_PURCHASE',
            'Purchase does not belong to this supplier',
          );
        }
        assertBranchAccess(actor, locked.branchId);
        if (['DRAFT', 'CANCELLED'].includes(locked.status)) {
          throw AppError.unprocessable(
            'INVALID_PURCHASE_STATUS',
            `Cannot pay a ${locked.status.toLowerCase()} purchase`,
          );
        }
        const p = await tx.purchase.findUniqueOrThrow({
          where: { id: input.purchaseId },
          select: {
            status: true,
            grandTotal: true,
            receivedTotal: true,
            returnedTotal: true,
            amountPaid: true,
          },
        });
        const finished = p.status === 'RECEIVED' || p.status === 'CLOSED';
        const payable = (finished ? p.receivedTotal : p.grandTotal)
          .minus(p.returnedTotal)
          .minus(p.amountPaid);
        if (amount.greaterThan(payable)) {
          throw AppError.unprocessable(
            'OVERPAYMENT',
            'Payment exceeds what is payable on this purchase',
            {
              payable: Decimal.max(payable, 0).toFixed(2),
            },
          );
        }
        await purchaseRepository.update(
          input.purchaseId,
          { amountPaid: p.amountPaid.plus(amount) },
          tx,
        );
        await settlePurchase(tx, input.purchaseId);
      }

      const id = randomUUID();
      const paymentNumber = await nextDocumentNumber(tx, 'SUPPLIER_PAYMENT', branch.code);
      const shift =
        input.method === 'CASH'
          ? await cashShiftRepository.findOpenForCashier(actor.id, branchId, tx)
          : null;
      await supplierRepository.createPayment(
        {
          id,
          paymentNumber,
          supplierId,
          purchaseId: input.purchaseId ?? null,
          branchId,
          amount,
          method: input.method,
          reference: input.reference ?? null,
          note: input.note ?? null,
          createdById: actor.id,
          cashShiftId: shift?.id ?? null,
          ...(input.paidAt ? { paidAt: input.paidAt } : {}),
        },
        tx,
      );
      if (shift) {
        await cashDrawerService.record(tx, {
          cashShiftId: shift.id,
          type: 'SUPPLIER_PAYMENT',
          amount,
          referenceType: 'SUPPLIER_PAYMENT',
          referenceId: id,
          reason: `${paymentNumber} to ${supplier.name}`,
          createdById: actor.id,
        });
      }
      await supplierAccountService.decreasePayable(tx, supplierId, amount, {
        entryType: 'PAYMENT',
        referenceType: 'SUPPLIER_PAYMENT',
        referenceId: id,
        referenceNo: paymentNumber,
        description: `${input.method} payment${input.reference ? ` (${input.reference})` : ''}`,
      });
      await auditService.record(tx, ctx, {
        action: AUDIT_ACTIONS.SUPPLIER_PAYMENT_RECORDED,
        entityType: 'SupplierPayment',
        entityId: id,
        branchId,
        metadata: {
          paymentNumber,
          supplierId,
          amount: amount.toFixed(2),
          method: input.method,
          purchaseId: input.purchaseId ?? null,
        },
      });
      return id;
    }, PURCHASE_TX);
    return toSupplierPaymentDto((await supplierRepository.findPayment(paymentId))!);
  },

  async listPayments(supplierId: string, query: ListSupplierPaymentsQuery) {
    await loadSupplier(supplierId);
    const where: Prisma.SupplierPaymentWhereInput = { supplierId };
    if (query.from || query.to)
      where.paidAt = {
        ...(query.from ? { gte: query.from } : {}),
        ...(query.to ? { lte: query.to } : {}),
      };
    const { items, total } = await supplierRepository.listPayments({
      where,
      ...toSkipTake(query),
      sortOrder: query.sortOrder,
    });
    return {
      items: items.map(toSupplierPaymentDto),
      pagination: buildPaginationMeta(query, total),
    };
  },
};

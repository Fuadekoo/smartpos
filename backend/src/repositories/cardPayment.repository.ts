import type { Db, TxClient } from '../config/database.js';
import { prisma } from '../config/database.js';
import { TAP_TO_PHONE_PROVIDER as TAP } from '../constants/payments.js';
import type {
  CardPaymentEventType,
  CardPaymentStatus,
  Prisma,
} from '../generated/prisma/client.js';

const cardPaymentSelect = {
  id: true,
  saleId: true,
  amount: true,
  currency: true,
  status: true,
  provider: true,
  environment: true,
  providerTxnId: true,
  authCode: true,
  maskedPan: true,
  cardBrand: true,
  idempotencyKey: true,
  errorCode: true,
  errorMessage: true,
  refundedAmount: true,
  otherTenders: true,
  note: true,
  initiatedById: true,
  approvedAt: true,
  claimedById: true,
  claimedDeviceId: true,
  claimedAt: true,
  verifiedAt: true,
  createdAt: true,
  updatedAt: true,
  sale: {
    select: {
      id: true,
      status: true,
      branchId: true,
      cashierId: true,
      invoiceNumber: true,
      grandTotal: true,
    },
  },
  initiatedBy: { select: { id: true, firstName: true, lastName: true } },
  claimedBy: { select: { id: true, firstName: true, lastName: true } },
  verifiedBy: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.CardPaymentSelect;

export type CardPaymentRecord = Prisma.CardPaymentGetPayload<{ select: typeof cardPaymentSelect }>;

const eventSelect = {
  id: true,
  type: true,
  source: true,
  fromStatus: true,
  toStatus: true,
  message: true,
  createdAt: true,
} satisfies Prisma.CardPaymentEventSelect;

export interface EventInput {
  cardPaymentId: string | null;
  type: CardPaymentEventType;
  source: 'API' | 'PROVIDER' | 'WEBHOOK' | 'RECONCILIATION' | 'SYSTEM' | 'DEVICE';
  fromStatus?: CardPaymentStatus | null;
  toStatus?: CardPaymentStatus | null;
  externalId?: string | null;
  message?: string | null;
  payload?: Prisma.InputJsonValue | null;
}

export const cardPaymentRepository = {
  findById(id: string, db: Db = prisma): Promise<CardPaymentRecord | null> {
    return db.cardPayment.findUnique({ where: { id }, select: cardPaymentSelect });
  },

  findByIdempotencyKey(key: string, db: Db = prisma): Promise<CardPaymentRecord | null> {
    return db.cardPayment.findUnique({ where: { idempotencyKey: key }, select: cardPaymentSelect });
  },

  findManyByProviderIds(
    ids: { providerTxnIds: string[]; references: string[] },
    db: Db = prisma,
  ): Promise<CardPaymentRecord[]> {
    const or: Prisma.CardPaymentWhereInput[] = [];
    if (ids.providerTxnIds.length) or.push({ providerTxnId: { in: ids.providerTxnIds } });
    if (ids.references.length) or.push({ id: { in: ids.references } });
    if (or.length === 0) return Promise.resolve([]);
    return db.cardPayment.findMany({ where: { OR: or }, select: cardPaymentSelect, take: 20 });
  },

  /** Payments on this sale that hold, or may soon hold, the customer's money. */
  findActiveForSale(saleId: string, db: Db = prisma) {
    return db.cardPayment.findMany({
      where: { saleId, status: { in: ['PENDING', 'APPROVED', 'PARTIALLY_REFUNDED'] } },
      select: cardPaymentSelect,
    });
  },

  countForSale(saleId: string, db: Db = prisma) {
    return db.cardPayment.count({ where: { saleId } });
  },

  create(data: Prisma.CardPaymentUncheckedCreateInput, tx: TxClient) {
    return tx.cardPayment.create({ data, select: { id: true } });
  },

  /**
   * Compare-and-set: updates only if the payment is still in `from`. Returns
   * false when someone else (webhook, reconciliation) changed it first.
   */
  async updateIfStatus(
    id: string,
    from: CardPaymentStatus,
    data: Prisma.CardPaymentUncheckedUpdateManyInput,
    db: Db = prisma,
  ): Promise<boolean> {
    const result = await db.cardPayment.updateMany({ where: { id, status: from }, data });
    return result.count === 1;
  },

  update(id: string, data: Prisma.CardPaymentUncheckedUpdateInput, db: Db = prisma) {
    return db.cardPayment.update({ where: { id }, data, select: { id: true } });
  },

  async addEvent(event: EventInput, db: Db = prisma) {
    await db.cardPaymentEvent.create({
      data: {
        cardPaymentId: event.cardPaymentId,
        type: event.type,
        source: event.source,
        fromStatus: event.fromStatus ?? null,
        toStatus: event.toStatus ?? null,
        externalId: event.externalId ?? null,
        message: event.message?.slice(0, 500) ?? null,
        ...(event.payload != null ? { payload: event.payload } : {}),
      },
    });
  },

  listEvents(cardPaymentId: string, db: Db = prisma) {
    return db.cardPaymentEvent.findMany({
      where: { cardPaymentId },
      orderBy: { createdAt: 'asc' },
      select: eventSelect,
    });
  },

  async list(
    params: { where: Prisma.CardPaymentWhereInput; skip: number; take: number },
    db: Db = prisma,
  ) {
    const [items, total] = await Promise.all([
      db.cardPayment.findMany({
        where: params.where,
        orderBy: { createdAt: 'desc' },
        skip: params.skip,
        take: params.take,
        select: cardPaymentSelect,
      }),
      db.cardPayment.count({ where: params.where }),
    ]);
    return { items, total };
  },

  /** PENDING web-gateway payments created before `before` (reconciliation). */
  findStalePending(before: Date, limit: number, db: Db = prisma) {
    return db.cardPayment.findMany({
      where: { status: 'PENDING', createdAt: { lt: before }, provider: { not: TAP } },
      orderBy: { createdAt: 'asc' },
      take: limit,
      select: cardPaymentSelect,
    });
  },

  /**
   * Card money that may need to go back to the customer: approvals whose sale
   * never completed (orphans) or was cancelled, and reversals to retry.
   */
  findNeedingReversal(before: Date, limit: number, db: Db = prisma) {
    return db.cardPayment.findMany({
      where: {
        status: { in: ['APPROVED', 'PARTIALLY_REFUNDED'] },
        updatedAt: { lt: before },
        AND: [
          {
            OR: [
              // Orphaned approval, or a cancelled sale still holding card money.
              { sale: { status: { in: ['HELD', 'CANCELLED'] } } },
              // An earlier automatic void/refund (e.g. after a return) did not go through.
              { errorCode: { in: ['REVERSAL_FAILED', 'REVERSAL_PENDING'] } },
            ],
          },
          // Flagged for a person (money moved outside the system): never automatic.
          { OR: [{ errorCode: null }, { errorCode: { not: 'CHECK_GATEWAY' } }] },
        ],
      },
      orderBy: { updatedAt: 'asc' },
      take: limit,
      select: cardPaymentSelect,
    });
  },

  // ---------------------------------------------------------------------------
  // Tap to phone
  // ---------------------------------------------------------------------------

  /**
   * Tap payments a phone can pick up: PENDING and either unclaimed (and still
   * inside the claim window) or already claimed by this device (it restarted).
   */
  findTapPending(
    params: { branch: string | { in: string[] } | undefined; deviceId: string; createdAfter: Date },
    db: Db = prisma,
  ) {
    return db.cardPayment.findMany({
      where: {
        provider: TAP,
        status: 'PENDING',
        ...(params.branch ? { sale: { branchId: params.branch } } : {}),
        OR: [
          { claimedDeviceId: null, createdAt: { gte: params.createdAfter } },
          { claimedDeviceId: params.deviceId },
        ],
      },
      orderBy: { createdAt: 'asc' },
      take: 50,
      select: cardPaymentSelect,
    });
  },

  /**
   * Claims a PENDING tap payment for one device (compare-and-set): succeeds if
   * nobody has claimed it yet, or this same device and user did (a repeat).
   */
  async claim(
    id: string,
    claim: { userId: string; deviceId: string; createdAfter: Date },
    db: Db = prisma,
  ): Promise<boolean> {
    const result = await db.cardPayment.updateMany({
      where: {
        id,
        provider: TAP,
        status: 'PENDING',
        OR: [
          { claimedDeviceId: null, createdAt: { gte: claim.createdAfter } },
          { claimedDeviceId: claim.deviceId, claimedById: claim.userId },
        ],
      },
      data: { claimedById: claim.userId, claimedDeviceId: claim.deviceId, claimedAt: new Date() },
    });
    return result.count === 1;
  },

  /** Cancels a tap payment no phone has claimed yet (compare-and-set). */
  async cancelUnclaimed(id: string, tx: TxClient): Promise<boolean> {
    const result = await tx.cardPayment.updateMany({
      where: { id, provider: TAP, status: 'PENDING', claimedDeviceId: null },
      data: {
        status: 'CANCELLED',
        errorCode: 'CANCELLED',
        errorMessage: 'Cancelled at the till before a phone took it',
      },
    });
    return result.count === 1;
  },

  /**
   * Tap payments no phone reported on in time: never claimed (created before
   * `unclaimedBefore`) or claimed with no result (claimed before `claimedBefore`).
   */
  findTapStale(unclaimedBefore: Date, claimedBefore: Date, limit: number, db: Db = prisma) {
    return db.cardPayment.findMany({
      where: {
        provider: TAP,
        status: 'PENDING',
        OR: [
          { claimedAt: null, createdAt: { lt: unclaimedBefore } },
          { claimedAt: { lt: claimedBefore } },
        ],
      },
      orderBy: { createdAt: 'asc' },
      take: limit,
      select: cardPaymentSelect,
    });
  },

  /** Total refunded on the sale's CARD tender rows (cancellation + returns). */
  async cardRefundsOnSale(saleId: string, db: Db = prisma) {
    const result = await db.payment.aggregate({
      where: { saleId, method: 'CARD', direction: 'REFUND', status: 'COMPLETED' },
      _sum: { amount: true },
    });
    return result._sum.amount;
  },

  /** Any payment from the other gateway environment (sandbox/production mix-up). */
  findOtherEnvironment(environment: 'SANDBOX' | 'PRODUCTION', db: Db = prisma) {
    return db.cardPayment.findFirst({
      where: { environment: { not: environment } },
      select: { id: true, environment: true },
    });
  },
};

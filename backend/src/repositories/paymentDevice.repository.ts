import type { Db } from '../config/database.js';
import { prisma } from '../config/database.js';
import type { Prisma } from '../generated/prisma/client.js';

const personSelect = { select: { id: true, firstName: true, lastName: true } } as const;

export const paymentDeviceSelect = {
  id: true,
  deviceId: true,
  name: true,
  branchId: true,
  isActive: true,
  pairedAt: true,
  lastSeenAt: true,
  lastIp: true,
  status: true,
  model: true,
  osVersion: true,
  appVersion: true,
  branch: { select: { id: true, name: true } },
  pairedBy: personSelect,
  lastUser: personSelect,
} satisfies Prisma.PaymentDeviceSelect;

export type PaymentDeviceRecord = Prisma.PaymentDeviceGetPayload<{
  select: typeof paymentDeviceSelect;
}>;

export const paymentDeviceRepository = {
  findById(id: string, db: Db = prisma): Promise<PaymentDeviceRecord | null> {
    return db.paymentDevice.findUnique({ where: { id }, select: paymentDeviceSelect });
  },

  findByDeviceId(deviceId: string, db: Db = prisma): Promise<PaymentDeviceRecord | null> {
    return db.paymentDevice.findUnique({ where: { deviceId }, select: paymentDeviceSelect });
  },

  list(where: Prisma.PaymentDeviceWhereInput, db: Db = prisma): Promise<PaymentDeviceRecord[]> {
    return db.paymentDevice.findMany({
      where,
      select: paymentDeviceSelect,
      orderBy: [{ name: 'asc' }, { pairedAt: 'asc' }],
    });
  },

  upsertPaired(
    data: {
      deviceId: string;
      name: string;
      branchId: string | null;
      pairedById: string;
      model: string | null;
      osVersion: string | null;
      appVersion: string | null;
      lastIp: string | null;
    },
    db: Db = prisma,
  ): Promise<PaymentDeviceRecord> {
    const now = new Date();
    const fields = {
      name: data.name,
      branchId: data.branchId,
      pairedById: data.pairedById,
      model: data.model,
      osVersion: data.osVersion,
      appVersion: data.appVersion,
      lastIp: data.lastIp,
      lastUserId: data.pairedById,
      lastSeenAt: now,
      pairedAt: now,
      isActive: true,
    };
    return db.paymentDevice.upsert({
      where: { deviceId: data.deviceId },
      create: { deviceId: data.deviceId, ...fields },
      update: fields,
      select: paymentDeviceSelect,
    });
  },

  update(id: string, data: Prisma.PaymentDeviceUncheckedUpdateInput, db: Db = prisma) {
    return db.paymentDevice.update({ where: { id }, data, select: paymentDeviceSelect });
  },

  /** Records that the phone is alive; cheap, no select. */
  touch(
    deviceId: string,
    data: Pick<Prisma.PaymentDeviceUncheckedUpdateInput, 'lastUserId' | 'lastIp' | 'status'> & {
      appVersion?: string;
      model?: string;
      osVersion?: string;
    },
    db: Db = prisma,
  ) {
    return db.paymentDevice.updateMany({
      where: { deviceId },
      data: { ...data, lastSeenAt: new Date() },
    });
  },

  delete(id: string, db: Db = prisma) {
    return db.paymentDevice.delete({ where: { id } });
  },

  /** Tap payments a phone is charging right now (for the status screen). */
  activePayments(deviceIds: string[], db: Db = prisma) {
    if (deviceIds.length === 0) return Promise.resolve([]);
    return db.cardPayment.findMany({
      where: { provider: 'tap-to-phone', status: 'PENDING', claimedDeviceId: { in: deviceIds } },
      select: { id: true, amount: true, currency: true, claimedDeviceId: true },
    });
  },

  // --- pairing codes -------------------------------------------------------------

  createCode(
    data: {
      codeHash: string;
      name: string | null;
      branchId: string | null;
      createdById: string;
      expiresAt: Date;
    },
    db: Db = prisma,
  ) {
    return db.devicePairingCode.create({ data });
  },

  findCodeById(id: string, db: Db = prisma) {
    return db.devicePairingCode.findUnique({ where: { id } });
  },

  findCodeByHash(codeHash: string, db: Db = prisma) {
    return db.devicePairingCode.findUnique({ where: { codeHash } });
  },

  /** Single use: only one phone can win the code (compare-and-set). */
  async useCode(id: string, deviceId: string, db: Db = prisma): Promise<boolean> {
    const { count } = await db.devicePairingCode.updateMany({
      where: { id, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date(), usedByDeviceId: deviceId },
    });
    return count === 1;
  },

  /** Old codes are useless; keep the table small. */
  deleteExpiredCodes(before: Date, db: Db = prisma) {
    return db.devicePairingCode.deleteMany({ where: { expiresAt: { lt: before } } });
  },
};

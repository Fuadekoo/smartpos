import type { Db } from '../config/database.js';
import { prisma } from '../config/database.js';

const DAY = 86_400_000;

/** Housekeeping deletes of data that has no further business value. */
export const maintenanceRepository = {
  /** Refresh tokens that expired more than `retentionDays` ago (kept a while for reuse forensics). */
  async deleteExpiredRefreshTokens(retentionDays: number, db: Db = prisma) {
    const cutoff = new Date(Date.now() - retentionDays * DAY);
    return (await db.refreshToken.deleteMany({ where: { expiresAt: { lt: cutoff } } })).count;
  },

  /** Password reset tokens that are used or expired, older than one day. */
  async deleteStalePasswordResetTokens(db: Db = prisma) {
    const cutoff = new Date(Date.now() - DAY);
    return (
      await db.passwordResetToken.deleteMany({
        where: { OR: [{ expiresAt: { lt: cutoff } }, { usedAt: { lt: cutoff } }] },
      })
    ).count;
  },

  /** Image paths of every product (archived ones too) that uses an uploaded image. */
  async referencedUploadImages(db: Db = prisma): Promise<Set<string>> {
    const rows = await db.product.findMany({
      where: { imageUrl: { startsWith: '/uploads/' } },
      select: { imageUrl: true },
    });
    return new Set(rows.map((r) => r.imageUrl).filter((u): u is string => u !== null));
  },

  async deleteExpiredIdempotencyKeys(db: Db = prisma) {
    return (await db.idempotencyKey.deleteMany({ where: { expiresAt: { lt: new Date() } } })).count;
  },
};

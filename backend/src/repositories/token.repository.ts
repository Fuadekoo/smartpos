import type { Db } from '../config/database.js';
import { prisma } from '../config/database.js';

export const refreshTokenRepository = {
  create(
    data: {
      id: string;
      userId: string;
      tokenHash: string;
      familyId: string;
      expiresAt: Date;
      createdByIp: string | null;
      userAgent: string | null;
    },
    db: Db = prisma,
  ) {
    return db.refreshToken.create({ data, select: { id: true } });
  },

  findByHash(tokenHash: string, db: Db = prisma) {
    return db.refreshToken.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        userId: true,
        familyId: true,
        expiresAt: true,
        revokedAt: true,
      },
    });
  },

  /**
   * Revokes a single active token. Returns false when it was already revoked,
   * which is how concurrent double-use of one refresh token is detected.
   */
  async revokeIfActive(
    id: string,
    reason: string,
    replacedById: string | null,
    db: Db = prisma,
  ): Promise<boolean> {
    const result = await db.refreshToken.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: new Date(), revokeReason: reason, replacedById },
    });
    return result.count === 1;
  },

  revokeFamily(familyId: string, reason: string, db: Db = prisma) {
    return db.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date(), revokeReason: reason },
    });
  },

  revokeAllForUser(userId: string, reason: string, db: Db = prisma) {
    return db.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date(), revokeReason: reason },
    });
  },

  /** Housekeeping: remove tokens expired more than `olderThanDays` ago. */
  deleteExpired(olderThanDays = 30, db: Db = prisma) {
    const cutoff = new Date(Date.now() - olderThanDays * 86_400_000);
    return db.refreshToken.deleteMany({ where: { expiresAt: { lt: cutoff } } });
  },
};

export const passwordResetTokenRepository = {
  create(data: { userId: string; tokenHash: string; expiresAt: Date }, db: Db = prisma) {
    return db.passwordResetToken.create({ data, select: { id: true } });
  },

  findByHash(tokenHash: string, db: Db = prisma) {
    return db.passwordResetToken.findUnique({
      where: { tokenHash },
      select: { id: true, userId: true, expiresAt: true, usedAt: true },
    });
  },

  /** Marks the token used; false if it was already consumed (prevents replay). */
  async markUsed(id: string, db: Db = prisma): Promise<boolean> {
    const result = await db.passwordResetToken.updateMany({
      where: { id, usedAt: null },
      data: { usedAt: new Date() },
    });
    return result.count === 1;
  },

  /** Invalidate any outstanding reset tokens for a user. */
  invalidateForUser(userId: string, db: Db = prisma) {
    return db.passwordResetToken.updateMany({
      where: { userId, usedAt: null },
      data: { usedAt: new Date() },
    });
  },
};

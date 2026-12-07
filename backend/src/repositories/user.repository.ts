import type { Db } from '../config/database.js';
import { prisma } from '../config/database.js';
import type { Prisma } from '../generated/prisma/client.js';

/** Public user shape. Never includes passwordHash or lockout internals. */
export const userPublicSelect = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  username: true,
  phone: true,
  isActive: true,
  hasAllBranchAccess: true,
  defaultBranchId: true,
  mustChangePassword: true,
  lastLoginAt: true,
  deactivatedAt: true,
  createdAt: true,
  updatedAt: true,
  role: { select: { id: true, name: true, displayName: true } },
  branches: { select: { branch: { select: { id: true, code: true, name: true } } } },
} satisfies Prisma.UserSelect;

export type UserPublicRecord = Prisma.UserGetPayload<{ select: typeof userPublicSelect }>;

/** Everything `authenticate` needs to build req.user in a single query. */
const authSelect = {
  id: true,
  email: true,
  firstName: true,
  lastName: true,
  isActive: true,
  hasAllBranchAccess: true,
  defaultBranchId: true,
  mustChangePassword: true,
  tokenVersion: true,
  role: {
    select: {
      id: true,
      name: true,
      permissions: { select: { permission: { select: { key: true } } } },
    },
  },
  branches: { select: { branchId: true } },
} satisfies Prisma.UserSelect;

export type UserAuthRecord = Prisma.UserGetPayload<{ select: typeof authSelect }>;

/** Fields needed to verify credentials at login. */
const credentialSelect = {
  id: true,
  email: true,
  passwordHash: true,
  isActive: true,
  failedLoginAttempts: true,
  lockedUntil: true,
} satisfies Prisma.UserSelect;

export const userRepository = {
  findAuthById(id: string, db: Db = prisma): Promise<UserAuthRecord | null> {
    return db.user.findUnique({ where: { id }, select: authSelect });
  },

  /** Login accepts email (case-insensitive) or username. */
  findCredentialsByIdentifier(identifier: string, db: Db = prisma) {
    const value = identifier.trim();
    return db.user.findFirst({
      where: value.includes('@')
        ? { email: { equals: value, mode: 'insensitive' } }
        : { username: { equals: value, mode: 'insensitive' } },
      select: credentialSelect,
    });
  },

  findPasswordHash(id: string, db: Db = prisma) {
    return db.user.findUnique({ where: { id }, select: { id: true, passwordHash: true } });
  },

  findPublicById(id: string, db: Db = prisma): Promise<UserPublicRecord | null> {
    return db.user.findUnique({ where: { id }, select: userPublicSelect });
  },

  findByEmail(email: string, db: Db = prisma) {
    return db.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } },
      select: { id: true, email: true, firstName: true, isActive: true },
    });
  },

  async list(
    params: {
      where: Prisma.UserWhereInput;
      orderBy: Prisma.UserOrderByWithRelationInput;
      skip: number;
      take: number;
    },
    db: Db = prisma,
  ): Promise<{ items: UserPublicRecord[]; total: number }> {
    const [items, total] = await Promise.all([
      db.user.findMany({ ...params, select: userPublicSelect }),
      db.user.count({ where: params.where }),
    ]);
    return { items, total };
  },

  create(data: Prisma.UserUncheckedCreateInput, db: Db = prisma) {
    return db.user.create({ data, select: userPublicSelect });
  },

  update(id: string, data: Prisma.UserUncheckedUpdateInput, db: Db = prisma) {
    return db.user.update({ where: { id }, data, select: userPublicSelect });
  },

  async replaceBranches(userId: string, branchIds: string[], db: Db) {
    await db.userBranch.deleteMany({ where: { userId } });
    if (branchIds.length) {
      await db.userBranch.createMany({
        data: branchIds.map((branchId) => ({ userId, branchId })),
        skipDuplicates: true,
      });
    }
  },

  recordFailedLogin(id: string, attempts: number, lockedUntil: Date | null, db: Db = prisma) {
    return db.user.update({
      where: { id },
      data: { failedLoginAttempts: attempts, lockedUntil },
      select: { id: true },
    });
  },

  recordSuccessfulLogin(id: string, db: Db = prisma) {
    return db.user.update({
      where: { id },
      data: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() },
      select: { id: true },
    });
  },

  setPassword(
    id: string,
    passwordHash: string,
    options: { mustChangePassword: boolean },
    db: Db = prisma,
  ) {
    return db.user.update({
      where: { id },
      data: {
        passwordHash,
        passwordChangedAt: new Date(),
        mustChangePassword: options.mustChangePassword,
        failedLoginAttempts: 0,
        lockedUntil: null,
        tokenVersion: { increment: 1 },
      },
      select: { id: true, tokenVersion: true },
    });
  },

  /** Invalidates every access token already issued to the user. */
  bumpTokenVersion(id: string, db: Db = prisma) {
    return db.user.update({
      where: { id },
      data: { tokenVersion: { increment: 1 } },
      select: { tokenVersion: true },
    });
  },

  countActiveInRole(roleName: string, db: Db = prisma) {
    return db.user.count({ where: { isActive: true, role: { name: roleName } } });
  },

  /** Active users with these usernames, for the demo sign-in list. */
  findActiveByUsernames(usernames: string[], db: Db = prisma) {
    return db.user.findMany({
      where: { isActive: true, username: { in: usernames } },
      select: {
        username: true,
        email: true,
        firstName: true,
        lastName: true,
        role: { select: { name: true, displayName: true } },
      },
    });
  },
};

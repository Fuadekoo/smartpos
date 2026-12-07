import type { DbClient } from '../../src/config/database.js';
import { env } from '../../src/config/env.js';
import {
  DEFAULT_DEMO_PASSWORD,
  DEMO_ACCOUNTS as SEED_USERS,
} from '../../src/constants/demoAccounts.js';
import { SYSTEM_ROLES, type SystemRoleName } from '../../src/constants/permissions.js';
import { hashPassword, passwordSchema } from '../../src/utils/password.js';

export interface SeededUser {
  role: SystemRoleName;
  username: string;
  email: string;
  created: boolean;
}

export interface UsersSeedResult {
  users: SeededUser[];
  /** Password given to the users created in this run. */
  password: string;
  mustChangePassword: boolean;
}

function resolvePassword(value: string | undefined, variable: string): string {
  const password = value ?? DEFAULT_DEMO_PASSWORD;
  const check = passwordSchema.safeParse(password);
  if (!check.success) {
    throw new Error(
      `${variable} does not meet the password policy: ${check.error.issues[0]?.message}`,
    );
  }
  return password;
}

/**
 * Seeds the administrator and, when `includeRoleUsers` is set, one user for
 * every other system role, all with the same password (default "Demo123!").
 * Existing accounts are never modified, so the seed is safe to re-run.
 *
 * In production the administrator's password must come from
 * SEED_ADMIN_PASSWORD and every seeded user must change it at first login.
 */
export async function seedUsers(
  db: DbClient,
  mainBranchId: string,
  options: { includeRoleUsers: boolean },
): Promise<UsersSeedResult> {
  const isProduction = process.env.NODE_ENV === 'production';
  if (isProduction && !process.env.SEED_ADMIN_PASSWORD) {
    const adminExists = await db.user.count({ where: { role: { name: SYSTEM_ROLES.ADMIN } } });
    if (!adminExists) {
      throw new Error(
        'SEED_ADMIN_PASSWORD is required to seed the first administrator in production',
      );
    }
  }
  const password = resolvePassword(env.SEED_PASSWORD, 'SEED_PASSWORD');
  const adminPassword = isProduction
    ? resolvePassword(process.env.SEED_ADMIN_PASSWORD, 'SEED_ADMIN_PASSWORD')
    : password;
  const mustChangePassword = isProduction;

  const adminEmail = (process.env.SEED_ADMIN_EMAIL ?? 'admin@supermarket.local')
    .trim()
    .toLowerCase();
  const domain = adminEmail.split('@')[1] ?? 'supermarket.local';
  const hashes = new Map<string, string>();
  const hashFor = async (plain: string) => {
    if (!hashes.has(plain)) hashes.set(plain, await hashPassword(plain));
    return hashes.get(plain)!;
  };

  const roles = await db.role.findMany({
    where: { name: { in: SEED_USERS.map((u) => u.role) } },
    select: { id: true, name: true },
  });
  const roleId = (name: SystemRoleName) => {
    const role = roles.find((r) => r.name === name);
    if (!role) throw new Error(`Role ${name} is missing; seed roles first`);
    return role.id;
  };

  const users: SeededUser[] = [];
  for (const def of SEED_USERS) {
    const isAdmin = def.role === SYSTEM_ROLES.ADMIN;
    if (!isAdmin && !options.includeRoleUsers) continue;
    const email = isAdmin ? adminEmail : `${def.username}@${domain}`;

    // The administrator is only created when no ADMIN exists at all.
    const existing = isAdmin
      ? await db.user.findFirst({
          where: { role: { name: SYSTEM_ROLES.ADMIN } },
          orderBy: { createdAt: 'asc' },
          select: { email: true, username: true },
        })
      : await db.user.findFirst({
          where: { OR: [{ username: def.username }, { email }] },
          select: { email: true, username: true },
        });
    if (existing) {
      users.push({
        role: def.role,
        username: existing.username ?? def.username,
        email: existing.email,
        created: false,
      });
      continue;
    }

    await db.user.create({
      data: {
        firstName: def.firstName,
        lastName: def.lastName,
        email,
        username: def.username,
        passwordHash: await hashFor(isAdmin ? adminPassword : password),
        passwordChangedAt: new Date(),
        roleId: roleId(def.role),
        hasAllBranchAccess: def.hasAllBranchAccess,
        defaultBranchId: mainBranchId,
        mustChangePassword,
        branches: { create: { branchId: mainBranchId } },
      },
    });
    users.push({ role: def.role, username: def.username, email, created: true });
  }
  return { users, password, mustChangePassword };
}

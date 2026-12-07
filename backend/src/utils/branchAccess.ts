import type { AuthUser } from '../types/auth.js';
import { AppError } from './AppError.js';

/**
 * Branch-level data isolation. Users with `hasAllBranchAccess` (and super
 * admins) see every branch; everyone else only the branches assigned to them.
 */

export function canAccessBranch(user: AuthUser, branchId: string): boolean {
  return user.hasAllBranchAccess || user.branchIds.includes(branchId);
}

export function assertBranchAccess(user: AuthUser, branchId: string): void {
  if (!canAccessBranch(user, branchId)) {
    throw new AppError(403, 'BRANCH_ACCESS_DENIED', 'You do not have access to this branch');
  }
}

/**
 * Prisma filter for a `branchId` column limited to the user's branches,
 * optionally narrowed to one requested branch (validated).
 * Returns undefined when no restriction applies.
 */
export function branchScope(
  user: AuthUser,
  requestedBranchId?: string,
): string | { in: string[] } | undefined {
  if (requestedBranchId) {
    assertBranchAccess(user, requestedBranchId);
    return requestedBranchId;
  }
  return user.hasAllBranchAccess ? undefined : { in: [...user.branchIds] };
}

/**
 * Resolves the single branch an operation applies to (e.g. a sale):
 * explicit request → user's default branch → their only branch.
 */
export function resolveBranchId(user: AuthUser, requestedBranchId?: string | null): string {
  const candidate =
    requestedBranchId ??
    user.defaultBranchId ??
    (user.branchIds.length === 1 ? user.branchIds[0] : undefined);
  if (!candidate) {
    throw AppError.badRequest('branchId is required: you have access to more than one branch');
  }
  assertBranchAccess(user, candidate);
  return candidate;
}

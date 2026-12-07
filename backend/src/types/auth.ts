import type { PermissionKey } from '../constants/permissions.js';

/** The authenticated principal attached to req.user by `authenticate`. */
export interface AuthUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  roleId: string;
  roleName: string;
  isAdmin: boolean;
  permissions: ReadonlySet<PermissionKey>;
  hasAllBranchAccess: boolean;
  branchIds: readonly string[];
  defaultBranchId: string | null;
  mustChangePassword: boolean;
}

/** Request metadata recorded with audit entries and sessions. */
export interface RequestContext {
  userId: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string | null;
}

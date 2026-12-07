/** Administration: users, roles, permissions, branches, settings and the audit log. */
import { ApiError, api, errorMessage, type QueryParams } from "@/lib/api/client";
import type { BranchRef } from "@/lib/api/types";
import { humanize } from "@/lib/format";

/** The top role: holds every permission, can't be edited, only it manages its own accounts. */
export const ADMIN_ROLE = "ADMIN";

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------
export interface AdminUser {
  id: string;
  firstName: string;
  lastName: string;
  fullName: string;
  email: string;
  username: string | null;
  phone: string | null;
  isActive: boolean;
  hasAllBranchAccess: boolean;
  defaultBranchId: string | null;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  /** Connected to real-time updates right now. */
  isOnline?: boolean;
  /** When the user was last connected (since the API started), if offline. */
  lastSeenAt?: string | null;
  deactivatedAt: string | null;
  createdAt: string;
  updatedAt: string;
  role: { id: string; name: string; displayName: string };
  branches: BranchRef[];
}

export interface CreateUserInput {
  firstName: string;
  lastName: string;
  email: string;
  username?: string;
  phone?: string;
  password: string;
  roleId: string;
  hasAllBranchAccess: boolean;
  branchIds: string[];
  defaultBranchId?: string;
  mustChangePassword: boolean;
}

export interface UpdateUserInput {
  firstName?: string;
  lastName?: string;
  email?: string;
  username?: string | null;
  phone?: string | null;
  roleId?: string;
  hasAllBranchAccess?: boolean;
  branchIds?: string[];
  defaultBranchId?: string | null;
}

export const usersApi = {
  list: (query: QueryParams) => api.list<AdminUser>("/users", query),
  get: (id: string) => api.get<AdminUser>(`/users/${id}`),
  create: (input: CreateUserInput) => api.post<AdminUser>("/users", input),
  update: (id: string, input: UpdateUserInput) => api.patch<AdminUser>(`/users/${id}`, input),
  activate: (id: string) => api.post<AdminUser>(`/users/${id}/activate`),
  deactivate: (id: string) => api.post<AdminUser>(`/users/${id}/deactivate`),
  resetPassword: (id: string, newPassword: string) =>
    api.post<null>(`/users/${id}/reset-password`, { newPassword }),
};

// ---------------------------------------------------------------------------
// Roles and permissions
// ---------------------------------------------------------------------------
export interface Role {
  id: string;
  name: string;
  displayName: string;
  description: string | null;
  isSystem: boolean;
  userCount: number;
  permissions: string[];
  createdAt: string;
  updatedAt: string;
}

export interface Permission {
  id: string;
  key: string;
  module: string;
  action: string;
  description: string | null;
}

export interface PermissionGroup {
  module: string;
  permissions: Permission[];
}

export interface RoleInput {
  name?: string;
  displayName?: string;
  description?: string | null;
}

export const rolesApi = {
  list: (query: QueryParams = {}) => api.list<Role>("/roles", { limit: 100, ...query }),
  get: (id: string) => api.get<Role>(`/roles/${id}`),
  create: (input: RoleInput & { permissions: string[] }) => api.post<Role>("/roles", input),
  update: (id: string, input: RoleInput) => api.patch<Role>(`/roles/${id}`, input),
  setPermissions: (id: string, permissions: string[]) =>
    api.put<Role>(`/roles/${id}/permissions`, { permissions }),
  remove: (id: string) => api.delete<null>(`/roles/${id}`),
  permissions: () => api.get<PermissionGroup[]>("/permissions/grouped"),
};

// ---------------------------------------------------------------------------
// Branches
// ---------------------------------------------------------------------------
export interface Branch {
  id: string;
  code: string;
  name: string;
  address: string | null;
  city: string | null;
  region: string | null;
  phone: string | null;
  email: string | null;
  tinNumber: string | null;
  isActive: boolean;
  manager: { id: string; fullName: string; email: string } | null;
  userCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface BranchInput {
  code?: string;
  name?: string;
  address?: string | null;
  city?: string | null;
  region?: string | null;
  phone?: string | null;
  email?: string | null;
  tinNumber?: string | null;
  managerId?: string | null;
}

export const branchesApi = {
  list: (query: QueryParams) => api.list<Branch>("/branches", query),
  create: (input: BranchInput) => api.post<Branch>("/branches", input),
  update: (id: string, input: BranchInput) => api.patch<Branch>(`/branches/${id}`, input),
  activate: (id: string) => api.post<Branch>(`/branches/${id}/activate`),
  deactivate: (id: string) => api.post<Branch>(`/branches/${id}/deactivate`),
};

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
export interface SettingOverride {
  branchId: string;
  branch: { code: string; name: string } | null;
  value: unknown;
  updatedAt: string;
}

export interface Setting {
  key: string;
  description: string;
  /** Whether a branch may override the global value. */
  branchOverride: boolean;
  value: unknown;
  default: unknown;
  isDefault: boolean;
  updatedAt: string | null;
  overrides: SettingOverride[];
}

export const settingsApi = {
  list: () => api.get<Setting[]>("/settings"),
  update: (key: string, value: unknown, branchId?: string) =>
    api.put<unknown>(`/settings/${encodeURIComponent(key)}`, { value, branchId }),
  /** Removes a branch override, or resets the global value to its default. */
  reset: (key: string, branchId?: string) =>
    api.delete<unknown>(`/settings/${encodeURIComponent(key)}`, { query: { branchId } }),
};

// ---------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------
export interface AuditLog {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  user: { id: string; name: string; email: string } | null;
  branch: { id: string; code: string } | null;
  oldValues: unknown;
  newValues: unknown;
  metadata: unknown;
  ipAddress: string | null;
  userAgent: string | null;
  requestId: string | null;
  createdAt: string;
}

/** Entity types the API records (there is no endpoint listing them). */
export const AUDIT_ENTITY_TYPES = [
  "Branch",
  "Brand",
  "BusinessSetting",
  "CashRegister",
  "CashShift",
  "Category",
  "Customer",
  "CustomerPayment",
  "Expense",
  "ExpenseCategory",
  "Inventory",
  "Product",
  "ProductPrice",
  "Purchase",
  "Role",
  "Sale",
  "SaleReturn",
  "StockAdjustment",
  "StockTransfer",
  "Supplier",
  "SupplierPayment",
  "TaxCategory",
  "Unit",
  "User",
] as const;

export const auditLogsApi = {
  list: (query: QueryParams) => api.list<AuditLog>("/audit-logs", query),
  actions: () => api.get<string[]>("/audit-logs/actions"),
};

/** "BusinessSetting" → "Business setting". */
export function entityLabel(type: string): string {
  return humanize(type.replace(/([a-z])([A-Z])/g, "$1_$2"));
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------
/** Readable message for admin API errors, naming what is missing where the API says. */
export function adminErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return errorMessage(error);
  const details = (error.details ?? {}) as Record<string, unknown>;
  switch (error.code) {
    case "PRIVILEGE_ESCALATION": {
      const missing = Array.isArray(details.missingPermissions)
        ? (details.missingPermissions as string[])
        : [];
      return missing.length
        ? `${error.message}. Missing: ${missing.join(", ")}.`
        : `${error.message}.`;
    }
    case "BRANCH_ACCESS_DENIED":
      return "You can only assign branches you have access to yourself.";
    case "LAST_ADMIN":
      return `${error.message}. Make another user an administrator first.`;
    case "LAST_ACTIVE_BRANCH":
      return "At least one branch must stay active.";
    case "OPEN_SHIFTS":
      return "This branch has open cash shifts. Close them before deactivating it.";
    default:
      return error.message;
  }
}

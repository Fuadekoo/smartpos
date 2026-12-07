/**
 * Single source of truth for permissions and default role grants.
 * Used by the seed, the authorization middleware (typed keys) and tests.
 * Permission keys follow "<module>:<action>".
 */

export const PERMISSIONS = {
  // Identity & access
  USERS_VIEW: 'users:view',
  USERS_CREATE: 'users:create',
  USERS_UPDATE: 'users:update',
  USERS_DEACTIVATE: 'users:deactivate',
  USERS_RESET_PASSWORD: 'users:reset_password',
  ROLES_VIEW: 'roles:view',
  ROLES_MANAGE: 'roles:manage',
  PERMISSIONS_VIEW: 'permissions:view',
  AUDIT_LOGS_VIEW: 'audit_logs:view',

  // Organisation
  BRANCHES_VIEW: 'branches:view',
  BRANCHES_MANAGE: 'branches:manage',
  SETTINGS_VIEW: 'settings:view',
  SETTINGS_MANAGE: 'settings:manage',

  // Catalog
  PRODUCTS_VIEW: 'products:view',
  PRODUCTS_CREATE: 'products:create',
  PRODUCTS_UPDATE: 'products:update',
  PRODUCTS_DELETE: 'products:delete',
  PRODUCTS_IMPORT: 'products:import',
  PRODUCTS_EXPORT: 'products:export',
  CATALOG_MANAGE: 'catalog:manage', // categories, brands, units, tax categories

  // Inventory
  INVENTORY_VIEW: 'inventory:view',
  INVENTORY_ADJUST: 'inventory:adjust',
  INVENTORY_TRANSFER: 'inventory:transfer',
  STOCK_MOVEMENTS_VIEW: 'stock_movements:view',

  // Point of sale & sales
  POS_SELL: 'pos:sell',
  POS_DISCOUNT: 'pos:discount',
  SALES_VIEW: 'sales:view', // own sales
  SALES_VIEW_ALL: 'sales:view_all', // every cashier's sales
  SALES_CANCEL: 'sales:cancel',
  SALES_RETURN: 'sales:return',

  // Purchasing & suppliers
  PURCHASES_VIEW: 'purchases:view',
  PURCHASES_CREATE: 'purchases:create',
  PURCHASES_APPROVE: 'purchases:approve',
  PURCHASES_RECEIVE: 'purchases:receive',
  PURCHASES_RETURN: 'purchases:return',
  SUPPLIERS_VIEW: 'suppliers:view',
  SUPPLIERS_MANAGE: 'suppliers:manage',
  SUPPLIER_PAYMENTS_MANAGE: 'supplier_payments:manage',

  // Customers
  CUSTOMERS_VIEW: 'customers:view',
  CUSTOMERS_MANAGE: 'customers:manage',
  CUSTOMER_PAYMENTS_MANAGE: 'customer_payments:manage',
  CUSTOMERS_CREDIT: 'customers:credit', // sell on credit, set credit limits

  // Expenses
  EXPENSES_VIEW: 'expenses:view',
  EXPENSES_MANAGE: 'expenses:manage',
  EXPENSES_VOID: 'expenses:void',

  // Cash management
  CASH_REGISTERS_VIEW: 'cash_registers:view',
  CASH_REGISTERS_MANAGE: 'cash_registers:manage',
  CASH_SHIFTS_OPERATE: 'cash_shifts:operate', // open/close own shift
  CASH_SHIFTS_MANAGE: 'cash_shifts:manage', // view/close any shift, cash in/out

  // Reporting
  DASHBOARD_VIEW: 'dashboard:view',
  REPORTS_VIEW: 'reports:view',
  REPORTS_FINANCIAL: 'reports:financial', // profit, valuation, cost data

  // Invoicing
  INVOICES_VIEW: 'invoices:view',
  INVOICES_MANAGE: 'invoices:manage', // submit / retry e-invoices
} as const;

export type PermissionKey = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const ALL_PERMISSIONS: readonly PermissionKey[] = Object.values(PERMISSIONS);

const DESCRIPTIONS: Partial<Record<PermissionKey, string>> = {
  'sales:view': 'View own sales',
  'sales:view_all': 'View sales of all cashiers',
  'catalog:manage': 'Manage categories, brands, units and tax categories',
  'cash_shifts:operate': 'Open and close own cash shift',
  'cash_shifts:manage': 'Manage any shift, cash additions and withdrawals',
  'reports:financial': 'View profit, cost and valuation figures',
  'invoices:manage': 'Submit and retry electronic invoices',
  'customers:credit': 'Sell on credit and set customer credit limits',
};

export function describePermission(key: PermissionKey): {
  key: PermissionKey;
  module: string;
  action: string;
  description: string;
} {
  const [module = key, action = ''] = key.split(':');
  const fallback = `${action.replace(/_/g, ' ')} ${module.replace(/_/g, ' ')}`;
  return {
    key,
    module,
    action,
    description: DESCRIPTIONS[key] ?? fallback.charAt(0).toUpperCase() + fallback.slice(1),
  };
}

// -----------------------------------------------------------------------------
// Roles
// -----------------------------------------------------------------------------

export const SYSTEM_ROLES = {
  ADMIN: 'ADMIN',
  MANAGER: 'MANAGER',
  CASHIER: 'CASHIER',
  INVENTORY_MANAGER: 'INVENTORY_MANAGER',
  ACCOUNTANT: 'ACCOUNTANT',
} as const;

export type SystemRoleName = (typeof SYSTEM_ROLES)[keyof typeof SYSTEM_ROLES];

/*
 * ADMIN is the top role: it implicitly holds every permission (including ones
 * added later), its permissions cannot be edited, only an ADMIN can manage an
 * ADMIN account, and the last active ADMIN cannot be demoted or deactivated.
 */

/** Former top role, replaced by ADMIN. The seed moves its users to ADMIN and deletes it. */
export const LEGACY_SUPER_ADMIN_ROLE = 'SUPER_ADMIN';

const P = PERMISSIONS;

const MANAGER_PERMISSIONS: PermissionKey[] = ALL_PERMISSIONS.filter(
  (key) =>
    ![
      P.USERS_CREATE,
      P.USERS_DEACTIVATE,
      P.ROLES_MANAGE,
      P.BRANCHES_MANAGE,
      P.SETTINGS_MANAGE,
    ].includes(key as never),
);

export const DEFAULT_ROLES: Record<
  SystemRoleName,
  { displayName: string; description: string; permissions: readonly PermissionKey[] }
> = {
  ADMIN: {
    displayName: 'Administrator',
    description: 'Full access to every feature: users, roles, branches, settings and operations',
    permissions: ALL_PERMISSIONS,
  },
  MANAGER: {
    displayName: 'Branch Manager',
    description: 'Runs daily branch operations, approvals, returns and reports',
    permissions: MANAGER_PERMISSIONS,
  },
  CASHIER: {
    displayName: 'Cashier',
    description: 'Operates the POS and their own cash shift',
    permissions: [
      P.PRODUCTS_VIEW,
      P.INVENTORY_VIEW,
      P.CUSTOMERS_VIEW,
      P.CUSTOMERS_MANAGE,
      P.POS_SELL,
      P.SALES_VIEW,
      P.CASH_REGISTERS_VIEW,
      P.CASH_SHIFTS_OPERATE,
      P.INVOICES_VIEW,
    ],
  },
  INVENTORY_MANAGER: {
    displayName: 'Inventory Manager',
    description: 'Manages products, stock, purchasing and suppliers',
    permissions: [
      P.BRANCHES_VIEW,
      P.PRODUCTS_VIEW,
      P.PRODUCTS_CREATE,
      P.PRODUCTS_UPDATE,
      P.PRODUCTS_DELETE,
      P.PRODUCTS_IMPORT,
      P.PRODUCTS_EXPORT,
      P.CATALOG_MANAGE,
      P.INVENTORY_VIEW,
      P.INVENTORY_ADJUST,
      P.INVENTORY_TRANSFER,
      P.STOCK_MOVEMENTS_VIEW,
      P.PURCHASES_VIEW,
      P.PURCHASES_CREATE,
      P.PURCHASES_RECEIVE,
      P.PURCHASES_RETURN,
      P.SUPPLIERS_VIEW,
      P.SUPPLIERS_MANAGE,
      P.DASHBOARD_VIEW,
      P.REPORTS_VIEW,
    ],
  },
  ACCOUNTANT: {
    displayName: 'Accountant',
    description: 'Financial records, payments, expenses, invoices and reports',
    permissions: [
      P.BRANCHES_VIEW,
      P.SETTINGS_VIEW,
      P.AUDIT_LOGS_VIEW,
      P.PRODUCTS_VIEW,
      P.INVENTORY_VIEW,
      P.STOCK_MOVEMENTS_VIEW,
      P.SALES_VIEW,
      P.SALES_VIEW_ALL,
      P.PURCHASES_VIEW,
      P.SUPPLIERS_VIEW,
      P.SUPPLIER_PAYMENTS_MANAGE,
      P.CUSTOMERS_VIEW,
      P.CUSTOMER_PAYMENTS_MANAGE,
      P.EXPENSES_VIEW,
      P.EXPENSES_MANAGE,
      P.EXPENSES_VOID,
      P.CASH_REGISTERS_VIEW,
      P.DASHBOARD_VIEW,
      P.REPORTS_VIEW,
      P.REPORTS_FINANCIAL,
      P.INVOICES_VIEW,
      P.INVOICES_MANAGE,
    ],
  },
};

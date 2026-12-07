import { SYSTEM_ROLES, type SystemRoleName } from './permissions.js';

/**
 * One demo account per system role. The seed creates them (see
 * prisma/seeds/users.seed.ts) and, while SEED_SAMPLE_DATA is on, the login
 * page offers them as one-click sign-ins (GET /auth/demo-accounts).
 */

/** Password of every seeded user unless SEED_PASSWORD overrides it. */
export const DEFAULT_DEMO_PASSWORD = 'Demo123!';

export interface DemoAccountDef {
  role: SystemRoleName;
  username: string;
  firstName: string;
  lastName: string;
  hasAllBranchAccess: boolean;
}

/** The first entry is the administrator. */
export const DEMO_ACCOUNTS: readonly DemoAccountDef[] = [
  {
    role: SYSTEM_ROLES.ADMIN,
    username: 'admin',
    firstName: 'System',
    lastName: 'Administrator',
    hasAllBranchAccess: true,
  },
  {
    role: SYSTEM_ROLES.MANAGER,
    username: 'manager',
    firstName: 'Branch',
    lastName: 'Manager',
    hasAllBranchAccess: false,
  },
  {
    role: SYSTEM_ROLES.CASHIER,
    username: 'cashier',
    firstName: 'Front',
    lastName: 'Cashier',
    hasAllBranchAccess: false,
  },
  {
    role: SYSTEM_ROLES.INVENTORY_MANAGER,
    username: 'inventory',
    firstName: 'Inventory',
    lastName: 'Manager',
    hasAllBranchAccess: false,
  },
  {
    role: SYSTEM_ROLES.ACCOUNTANT,
    username: 'accountant',
    firstName: 'Chief',
    lastName: 'Accountant',
    hasAllBranchAccess: false,
  },
];

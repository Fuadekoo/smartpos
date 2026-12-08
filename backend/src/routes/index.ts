import { Router } from 'express';
import { auditLogRouter, settingsRouter } from './admin.routes.js';
import { authRouter } from './auth.routes.js';
import { branchRouter } from './branch.routes.js';
import { cardPaymentRouter } from './cardPayment.routes.js';
import { cashRegisterRouter, cashShiftRouter } from './cashRegister.routes.js';
import { brandRouter, taxCategoryRouter, unitRouter } from './catalog.routes.js';
import { categoryRouter } from './category.routes.js';
import { customerRouter } from './customer.routes.js';
import { deviceRouter } from './device.routes.js';
import { expenseCategoryRouter, expenseRouter } from './expense.routes.js';
import { healthRouter } from './health.routes.js';
import { inventoryRouter, stockMovementRouter, stockTransferRouter } from './inventory.routes.js';
import { permissionRouter } from './permission.routes.js';
import { paymentRouter, posRouter, saleReturnRouter, saleRouter } from './pos.routes.js';
import { productRouter } from './product.routes.js';
import { purchaseRouter, supplierRouter } from './purchase.routes.js';
import { dashboardRouter, reportRouter } from './report.routes.js';
import { roleRouter } from './role.routes.js';
import { paymentSettingsRouter } from './paymentSettings.routes.js';
import { orderRouter, tapPaymentRouter } from './tapToPhone.routes.js';
import { uploadRouter } from './upload.routes.js';
import { userRouter } from './user.routes.js';

/**
 * Versioned API router mounted at env.API_PREFIX (/api/v1).
 *
 * Layered layout:
 *   routes/<feature>.routes.ts            URL + middleware + validators -> controller
 *   controllers/<feature>.controller.ts   thin HTTP layer (req -> service -> response)
 *   services/<feature>.service.ts         business rules and transactions
 *   repositories/<feature>.repository.ts  Prisma data access
 *   validators/<feature>.validator.ts     Zod request schemas (also feed Swagger)
 *
 * Mounts are listed in one table so tests can verify every route is documented.
 */
export const routeMounts: ReadonlyArray<readonly [path: string, router: Router]> = [
  ['/health', healthRouter],
  ['/auth', authRouter],
  ['/users', userRouter],
  ['/roles', roleRouter],
  ['/permissions', permissionRouter],
  ['/branches', branchRouter],
  ['/categories', categoryRouter],
  ['/brands', brandRouter],
  ['/units', unitRouter],
  ['/tax-categories', taxCategoryRouter],
  ['/products', productRouter],
  ['/uploads', uploadRouter],
  ['/inventory', inventoryRouter],
  ['/stock-transfers', stockTransferRouter],
  ['/stock-movements', stockMovementRouter],
  ['/pos', posRouter],
  ['/sales', saleRouter],
  ['/sale-returns', saleReturnRouter],
  ['/orders', orderRouter],
  // Tap to phone first: its routes only match its own paths and fall through otherwise.
  ['/payments', tapPaymentRouter],
  ['/payments', paymentRouter],
  ['/card-payments', cardPaymentRouter],
  ['/devices', deviceRouter],
  ['/payment-settings', paymentSettingsRouter],
  ['/suppliers', supplierRouter],
  ['/purchases', purchaseRouter],
  ['/customers', customerRouter],
  ['/expenses', expenseRouter],
  ['/expense-categories', expenseCategoryRouter],
  ['/cash-registers', cashRegisterRouter],
  ['/cash-shifts', cashShiftRouter],
  ['/reports', reportRouter],
  ['/dashboard', dashboardRouter],
  ['/settings', settingsRouter],
  ['/audit-logs', auditLogRouter],
];

export const apiRouter = Router();
for (const [path, router] of routeMounts) apiRouter.use(path, router);

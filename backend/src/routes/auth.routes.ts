import { Router } from 'express';
import { z } from 'zod';
import { authController } from '../controllers/auth.controller.js';
import { documentRoute } from '../docs/route.js';
import { authenticate } from '../middleware/authenticate.js';
import { authRateLimiter } from '../middleware/rateLimiter.js';
import { validated } from '../middleware/validate.js';
import {
  changePasswordSchema,
  demoAccountsResponseSchema,
  forgotPasswordSchema,
  loginResponseSchema,
  loginSchema,
  profileResponseSchema,
  refreshSchema,
  resetPasswordSchema,
} from '../validators/auth.validator.js';

export const authRouter = Router();
const allowPendingPasswordChange = authenticate({ allowPasswordChangeRequired: true });

authRouter.post(
  '/login',
  authRateLimiter,
  ...validated({ body: loginSchema }, authController.login),
);
authRouter.get('/demo-accounts', authController.demoAccounts);
authRouter.post('/refresh', ...validated({ body: refreshSchema }, authController.refresh));
authRouter.post('/logout', ...validated({ body: refreshSchema }, authController.logout));
authRouter.post('/logout-all', allowPendingPasswordChange, authController.logoutAll);
authRouter.get('/me', allowPendingPasswordChange, authController.me);
authRouter.post(
  '/change-password',
  allowPendingPasswordChange,
  ...validated({ body: changePasswordSchema }, authController.changePassword),
);
authRouter.post(
  '/forgot-password',
  authRateLimiter,
  ...validated({ body: forgotPasswordSchema }, authController.forgotPassword),
);
authRouter.post(
  '/reset-password',
  authRateLimiter,
  ...validated({ body: resetPasswordSchema }, authController.resetPassword),
);

// --- OpenAPI ------------------------------------------------------------------
const tags = ['Auth'];

documentRoute({
  method: 'get',
  path: '/auth/demo-accounts',
  tags,
  summary: 'Demo accounts for one-click sign-in',
  description:
    'Seeded demo users (one per role) with their password, for the login page. Empty unless ' +
    'SEED_SAMPLE_DATA is on (default: on outside production). Never enable it on a real store.',
  auth: false,
  response: demoAccountsResponseSchema,
});
documentRoute({
  method: 'post',
  path: '/auth/login',
  tags,
  summary: 'Log in',
  description:
    'Authenticates with email or username. Returns a short-lived access token and a refresh token ' +
    '(also set as an httpOnly cookie). Accounts lock temporarily after repeated failures.',
  auth: false,
  request: { body: loginSchema },
  response: loginResponseSchema,
  extraErrors: [423, 429],
});
documentRoute({
  method: 'post',
  path: '/auth/refresh',
  tags,
  summary: 'Rotate refresh token',
  description:
    'Exchanges a refresh token (body or cookie) for a new token pair. Refresh tokens are single-use; ' +
    'reusing one revokes every session from the same login. Includes the current profile.',
  auth: false,
  request: { body: refreshSchema },
  response: loginResponseSchema,
});
documentRoute({
  method: 'post',
  path: '/auth/logout',
  tags,
  summary: 'Log out current session',
  auth: false,
  request: { body: refreshSchema },
});
documentRoute({
  method: 'post',
  path: '/auth/logout-all',
  tags,
  summary: 'Log out of every session',
  response: z.object({ revokedSessions: z.number().int() }),
});
documentRoute({
  method: 'get',
  path: '/auth/me',
  tags,
  summary: 'Current user profile and permissions',
  response: profileResponseSchema,
});
documentRoute({
  method: 'post',
  path: '/auth/change-password',
  tags,
  summary: 'Change own password',
  description: 'Signs out all other sessions and returns a fresh token pair for this device.',
  request: { body: changePasswordSchema },
  response: loginResponseSchema,
  extraErrors: [400],
});
documentRoute({
  method: 'post',
  path: '/auth/forgot-password',
  tags,
  summary: 'Request a password reset',
  description: 'Always returns 200, whether or not the email exists.',
  auth: false,
  request: { body: forgotPasswordSchema },
  extraErrors: [429],
});
documentRoute({
  method: 'post',
  path: '/auth/reset-password',
  tags,
  summary: 'Reset password with a reset token',
  auth: false,
  request: { body: resetPasswordSchema },
  extraErrors: [400, 429],
});

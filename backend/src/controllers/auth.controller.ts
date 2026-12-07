import type { CookieOptions, Request, Response } from 'express';
import { env, isProduction } from '../config/env.js';
import type { ValidatedRequest } from '../middleware/validate.js';
import { authService } from '../services/auth.service.js';
import type { IssuedTokens } from '../services/token.service.js';
import { AppError } from '../utils/AppError.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { getRequestContext, requireUser } from '../utils/requestContext.js';
import type {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  refreshSchema,
  resetPasswordSchema,
} from '../validators/auth.validator.js';

/** Refresh cookie is httpOnly (no JS access) and only sent to /auth endpoints. */
function cookieOptions(expires?: Date): CookieOptions {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE ?? isProduction,
    sameSite: 'strict',
    path: `${env.API_PREFIX}/auth`,
    ...(expires ? { expires } : {}),
  };
}

function setRefreshCookie(res: Response, tokens: IssuedTokens): void {
  res.cookie(
    env.REFRESH_COOKIE_NAME,
    tokens.refreshToken,
    cookieOptions(tokens.refreshTokenExpiresAt),
  );
}

function readRefreshToken(
  req: Pick<Request, 'cookies'>,
  bodyToken: string | undefined,
): string | undefined {
  const cookies = req.cookies as Record<string, string | undefined> | undefined;
  return bodyToken ?? cookies?.[env.REFRESH_COOKIE_NAME];
}

function tokenBody(tokens: IssuedTokens) {
  return {
    accessToken: tokens.accessToken,
    accessTokenExpiresIn: tokens.accessTokenExpiresIn,
    refreshToken: tokens.refreshToken,
    refreshTokenExpiresAt: tokens.refreshTokenExpiresAt,
    tokenType: 'Bearer' as const,
  };
}

// Never cache responses that carry credentials.
function noStore(res: Response): void {
  res.setHeader('Cache-Control', 'no-store');
}

export const authController = {
  async demoAccounts(_req: Request, res: Response) {
    sendSuccess(res, await authService.listDemoAccounts());
  },

  async login(req: ValidatedRequest<{ body: typeof loginSchema }>, res: Response) {
    const result = await authService.login(
      req.body.identifier,
      req.body.password,
      getRequestContext(req),
    );
    setRefreshCookie(res, result);
    noStore(res);
    sendSuccess(res, { ...tokenBody(result), user: result.user }, { message: 'Login successful' });
  },

  async refresh(req: ValidatedRequest<{ body: typeof refreshSchema }>, res: Response) {
    const token = readRefreshToken(req, req.body.refreshToken);
    if (!token) {
      throw new AppError(401, 'REFRESH_TOKEN_REQUIRED', 'Refresh token is required');
    }
    try {
      const tokens = await authService.refresh(token, getRequestContext(req));
      setRefreshCookie(res, tokens);
      noStore(res);
      // The profile comes along so a page reload needs one round trip, not two.
      const user = await authService.getProfile(tokens.userId);
      sendSuccess(res, { ...tokenBody(tokens), user }, { message: 'Token refreshed' });
    } catch (error) {
      res.clearCookie(env.REFRESH_COOKIE_NAME, cookieOptions());
      throw error;
    }
  },

  async logout(req: ValidatedRequest<{ body: typeof refreshSchema }>, res: Response) {
    await authService.logout(readRefreshToken(req, req.body.refreshToken), getRequestContext(req));
    res.clearCookie(env.REFRESH_COOKIE_NAME, cookieOptions());
    sendSuccess(res, null, { message: 'Logged out' });
  },

  async logoutAll(req: Request, res: Response) {
    const result = await authService.logoutAll(requireUser(req), getRequestContext(req));
    res.clearCookie(env.REFRESH_COOKIE_NAME, cookieOptions());
    sendSuccess(res, result, { message: 'All sessions have been revoked' });
  },

  async me(req: Request, res: Response) {
    sendSuccess(res, await authService.getProfile(requireUser(req).id));
  },

  async changePassword(
    req: ValidatedRequest<{ body: typeof changePasswordSchema }>,
    res: Response,
  ) {
    const result = await authService.changePassword(
      requireUser(req),
      req.body.currentPassword,
      req.body.newPassword,
      getRequestContext(req),
    );
    setRefreshCookie(res, result);
    noStore(res);
    sendSuccess(
      res,
      { ...tokenBody(result), user: result.user },
      { message: 'Password changed. Other sessions have been signed out.' },
    );
  },

  async forgotPassword(
    req: ValidatedRequest<{ body: typeof forgotPasswordSchema }>,
    res: Response,
  ) {
    await authService.forgotPassword(req.body.email, getRequestContext(req));
    sendSuccess(res, null, {
      message: 'If an account exists for this email, password reset instructions have been sent',
    });
  },

  async resetPassword(req: ValidatedRequest<{ body: typeof resetPasswordSchema }>, res: Response) {
    await authService.resetPassword(req.body.token, req.body.newPassword, getRequestContext(req));
    sendSuccess(res, null, { message: 'Password has been reset. Please log in.' });
  },
};

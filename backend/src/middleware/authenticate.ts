import type { RequestHandler } from 'express';
import { userRepository } from '../repositories/user.repository.js';
import { buildAuthUser } from '../services/auth.service.js';
import { tokenService } from '../services/token.service.js';
import { AppError } from '../utils/AppError.js';

interface AuthenticateOptions {
  /**
   * Allow users flagged `mustChangePassword` through. Only for endpoints they
   * need to complete the change: /auth/me, /auth/change-password, /auth/logout.
   */
  allowPasswordChangeRequired?: boolean;
}

function extractBearer(header: string | undefined): string | undefined {
  if (!header) return undefined;
  const [scheme, token] = header.split(' ');
  return scheme?.toLowerCase() === 'bearer' && token ? token : undefined;
}

/**
 * Verifies the access token and loads the user fresh from the database on
 * every request, so deactivation, role/permission changes and password
 * changes take effect immediately instead of when the token expires.
 */
export function authenticate(options: AuthenticateOptions = {}): RequestHandler {
  return async (req, _res, next) => {
    const token = extractBearer(req.get('authorization'));
    if (!token) throw AppError.unauthorized();

    const payload = tokenService.verifyAccessToken(token);
    const record = await userRepository.findAuthById(payload.sub);
    if (!record || !record.isActive) {
      throw new AppError(401, 'INVALID_TOKEN', 'Account is not active');
    }

    // Password change, logout-all, admin reset or deactivation bump tokenVersion,
    // instantly invalidating every access token issued before it.
    if (payload.ver !== record.tokenVersion) {
      throw new AppError(401, 'TOKEN_REVOKED', 'Session has been revoked, please log in again');
    }

    const user = buildAuthUser(record);
    if (user.mustChangePassword && !options.allowPasswordChangeRequired) {
      throw new AppError(
        403,
        'PASSWORD_CHANGE_REQUIRED',
        'You must change your password before continuing',
      );
    }

    req.user = user;
    next();
  };
}

import type { RequestHandler } from 'express';
import type { PermissionKey } from '../constants/permissions.js';
import { AppError } from '../utils/AppError.js';

function check(mode: 'all' | 'any', permissions: PermissionKey[]): RequestHandler {
  return (req, _res, next) => {
    const user = req.user;
    if (!user) throw AppError.unauthorized();
    if (user.isAdmin) {
      next();
      return;
    }
    const granted =
      mode === 'all'
        ? permissions.every((p) => user.permissions.has(p))
        : permissions.some((p) => user.permissions.has(p));
    if (!granted) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action', {
        required: permissions,
        mode,
      });
    }
    next();
  };
}

/** Requires every listed permission. Use after `authenticate()`. */
export const requirePermission = (...permissions: PermissionKey[]) => check('all', permissions);

/** Requires at least one of the listed permissions. */
export const requireAnyPermission = (...permissions: PermissionKey[]) => check('any', permissions);

import type { Request } from 'express';
import type { AuthUser, RequestContext } from '../types/auth.js';
import { AppError } from './AppError.js';

/** Only the request fields these helpers read, so any typed Request variant fits. */
type RequestLike = Pick<Request, 'user' | 'ip' | 'id'> & { get(name: string): string | undefined };

export function getRequestContext(req: RequestLike): RequestContext {
  return {
    userId: req.user?.id ?? null,
    ipAddress: req.ip ?? null,
    userAgent: req.get('user-agent')?.slice(0, 512) ?? null,
    requestId: req.id ?? null,
  };
}

/** Returns the authenticated user or throws 401. Use in controllers behind `authenticate`. */
export function requireUser(req: Pick<Request, 'user'>): AuthUser {
  if (!req.user) throw AppError.unauthorized();
  return req.user;
}

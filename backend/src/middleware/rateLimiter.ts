import { rateLimit, type Options } from 'express-rate-limit';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';

const sharedOptions: Partial<Options> = {
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  // Delegate to the central error handler so the response envelope stays consistent.
  handler: (_req, _res, next) => next(AppError.tooManyRequests()),
};

/** General API limiter applied to every /api route. */
export const apiRateLimiter = rateLimit({
  ...sharedOptions,
  limit: env.RATE_LIMIT_MAX,
});

/**
 * Strict limiter for credential endpoints (login, password reset) to slow
 * brute-force attempts. Successful requests are not counted.
 */
export const authRateLimiter = rateLimit({
  ...sharedOptions,
  limit: env.AUTH_RATE_LIMIT_MAX,
  skipSuccessfulRequests: true,
  handler: (_req, _res, next) =>
    next(AppError.tooManyRequests('Too many authentication attempts, please try again later')),
});

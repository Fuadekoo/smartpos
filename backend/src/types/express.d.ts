// Augments Express' Request with fields attached by our middleware.
import type { AuthUser } from './auth.js';

declare global {
  namespace Express {
    interface Request {
      /** Correlation id, from the X-Request-Id header or generated per request. */
      id: string;
      /** Set by the `authenticate` middleware. */
      user?: AuthUser;
    }
  }
}

export {};

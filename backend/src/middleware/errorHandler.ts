import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { isProduction } from '../config/env.js';
import { logger } from '../config/logger.js';
import { AppError } from '../utils/AppError.js';
import type { ErrorBody } from '../utils/apiResponse.js';
import { formatZodIssues } from './validate.js';

/**
 * Translators turn library-specific errors into AppErrors.
 * Later phases register more (Prisma, JWT) via `registerErrorTranslator`
 * so this handler never needs to know about every library.
 */
type ErrorTranslator = (error: unknown) => AppError | undefined;
const translators: ErrorTranslator[] = [];

export function registerErrorTranslator(translator: ErrorTranslator): void {
  translators.push(translator);
}

interface HttpLikeError {
  status?: number;
  statusCode?: number;
  type?: string;
  expose?: boolean;
  message?: string;
}

function isHttpLikeError(error: unknown): error is HttpLikeError {
  return typeof error === 'object' && error !== null && ('status' in error || 'type' in error);
}

/** Errors produced by Express/body-parser (malformed JSON, payload too large...). */
function translateHttpError(error: unknown): AppError | undefined {
  if (!isHttpLikeError(error)) return undefined;
  switch (error.type) {
    case 'entity.parse.failed':
      return AppError.badRequest('Malformed JSON in request body');
    case 'entity.too.large':
      return new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
    case 'encoding.unsupported':
    case 'charset.unsupported':
      return new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported request encoding');
    default:
      break;
  }
  const status = error.statusCode ?? error.status;
  if (status && status >= 400 && status < 500 && error.expose) {
    return new AppError(status, 'BAD_REQUEST', error.message ?? 'Bad request');
  }
  return undefined;
}

function toAppError(error: unknown): AppError | undefined {
  if (error instanceof AppError) return error;
  if (error instanceof ZodError) {
    // A ZodError escaping a service means internal data failed a schema.
    return AppError.validation('Validation failed', formatZodIssues(error, 'body'));
  }
  for (const translate of translators) {
    const translated = translate(error);
    if (translated) return translated;
  }
  return translateHttpError(error);
}

export const errorHandler: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  const appError = toAppError(error);
  const statusCode = appError?.statusCode ?? 500;

  const logMeta = {
    requestId: req.id,
    method: req.method,
    path: req.originalUrl,
    statusCode,
  };
  if (!appError || statusCode >= 500) {
    logger.error('Unhandled error', { ...logMeta, error });
  } else {
    logger.debug('Request failed', { ...logMeta, code: appError.code });
  }

  const body: ErrorBody = {
    success: false,
    error: appError
      ? { code: appError.code, message: appError.message }
      : {
          code: 'INTERNAL_SERVER_ERROR',
          // Never leak internals (stack traces, SQL, file paths) in production.
          message:
            isProduction || !(error instanceof Error)
              ? 'An unexpected error occurred'
              : error.message,
        },
  };
  if (appError?.details !== undefined) body.error.details = appError.details;
  if (req.id) body.error.requestId = req.id;

  res.status(statusCode).json(body);
};

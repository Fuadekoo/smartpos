import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ParamsDictionary } from 'express-serve-static-core';
import type { ParsedQs } from 'qs';
import { z } from 'zod';
import { AppError } from '../utils/AppError.js';

export interface RequestSchemas {
  body?: z.ZodType;
  query?: z.ZodType;
  params?: z.ZodType;
}

type Infer<S, Fallback> = S extends z.ZodType ? z.output<S> : Fallback;

/**
 * Request type whose body/query/params reflect the validated (parsed) shapes.
 * Usage in a controller:
 *   (req: ValidatedRequest<{ body: typeof createProductSchema }>, res) => { req.body.name }
 */
export type ValidatedRequest<S extends RequestSchemas> = Request<
  Infer<S['params'], ParamsDictionary>,
  unknown,
  Infer<S['body'], unknown>,
  Infer<S['query'], ParsedQs>
>;

export interface ValidationIssue {
  location: 'body' | 'query' | 'params';
  path: string;
  message: string;
  code: string;
}

export function formatZodIssues(
  error: z.ZodError,
  location: ValidationIssue['location'],
): ValidationIssue[] {
  return error.issues.map((issue) => ({
    location,
    path: issue.path.map(String).join('.'),
    message: issue.message,
    code: issue.code,
  }));
}

/**
 * Validates and coerces request parts with Zod. Parsed values replace the raw
 * ones, so downstream handlers only ever see clean, typed data.
 * All parts are validated before failing, so clients receive every issue at once.
 */
export function validate(schemas: RequestSchemas): RequestHandler {
  return async (req, _res, next) => {
    const issues: ValidationIssue[] = [];
    const parts = ['params', 'query', 'body'] as const;

    for (const part of parts) {
      const schema = schemas[part];
      if (!schema) continue;

      const result = await schema.safeParseAsync(req[part] ?? {});
      if (!result.success) {
        issues.push(...formatZodIssues(result.error, part));
        continue;
      }

      if (part === 'query') {
        // Express 5 exposes req.query as a getter; shadow it with the parsed value.
        Object.defineProperty(req, 'query', {
          value: result.data,
          writable: true,
          configurable: true,
          enumerable: true,
        });
      } else {
        (req as unknown as Record<string, unknown>)[part] = result.data;
      }
    }

    if (issues.length) {
      next(AppError.validation('Request validation failed', issues));
      return;
    }
    next();
  };
}

export type ValidatedHandler<S extends RequestSchemas> = (
  req: ValidatedRequest<S>,
  res: Response,
  next: NextFunction,
) => unknown;

/**
 * Pairs `validate(schemas)` with a handler whose `req` is typed from the same
 * schemas. Express' own typings fix `req.query` to ParsedQs, so the single
 * cast lives here instead of in every controller.
 *
 *   router.post('/', authenticate, ...validated({ body: createProductSchema }, productController.create))
 */
export function validated<S extends RequestSchemas>(
  schemas: S,
  handler?: ValidatedHandler<S>,
): RequestHandler[] {
  const chain: RequestHandler[] = [validate(schemas)];
  if (handler) chain.push(handler as unknown as RequestHandler);
  return chain;
}

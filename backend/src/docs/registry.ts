import { extendZodWithOpenApi, OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';

// Adds `.openapi()` to Zod schemas so request validators double as API docs.
// Must run before any module defines documented schemas, hence its own module.
extendZodWithOpenApi(z);

/**
 * Single registry every feature module registers its paths and schemas on.
 * The same Zod schemas used by `validate()` are used for documentation, so
 * the docs cannot drift from actual validation rules.
 */
export const registry = new OpenAPIRegistry();

export const bearerAuth = registry.registerComponent('securitySchemes', 'bearerAuth', {
  type: 'http',
  scheme: 'bearer',
  bearerFormat: 'JWT',
});

export const ErrorResponseSchema = registry.register(
  'ErrorResponse',
  z
    .object({
      success: z.literal(false),
      error: z.object({
        code: z.string().openapi({ example: 'VALIDATION_ERROR' }),
        message: z.string().openapi({ example: 'Request validation failed' }),
        details: z.unknown().optional(),
        requestId: z.string().optional(),
      }),
    })
    .openapi({ description: 'Standard error envelope' }),
);

export const PaginationMetaSchema = registry.register(
  'PaginationMeta',
  z.object({
    page: z.number().int(),
    limit: z.number().int(),
    total: z.number().int(),
    totalPages: z.number().int(),
    hasNextPage: z.boolean(),
    hasPrevPage: z.boolean(),
  }),
);

/** Wraps a data schema in the standard success envelope. */
export function successResponse<T extends z.ZodType>(data: T) {
  return z.object({
    success: z.literal(true),
    message: z.string(),
    data,
  });
}

/** Wraps an item schema in the standard paginated list envelope. */
export function paginatedResponse<T extends z.ZodType>(item: T) {
  return z.object({
    success: z.literal(true),
    message: z.string(),
    data: z.array(item),
    meta: z.object({ pagination: PaginationMetaSchema }),
  });
}

const errorContent = (description: string) => ({
  description,
  content: { 'application/json': { schema: ErrorResponseSchema } },
});

/** Common error responses to spread into route definitions. */
export const commonErrorResponses = {
  400: errorContent('Bad request'),
  401: errorContent('Authentication required'),
  403: errorContent('Insufficient permissions'),
  422: errorContent('Validation or business rule error'),
  429: errorContent('Rate limit exceeded'),
  500: errorContent('Unexpected server error'),
} as const;

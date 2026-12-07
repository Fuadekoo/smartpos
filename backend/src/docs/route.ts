import type { RouteConfig } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import type { PermissionKey } from '../constants/permissions.js';
import { commonErrorResponses, paginatedResponse, registry, successResponse } from './registry.js';

const emptyData = z.null();

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

interface DocumentRouteOptions {
  method: Method;
  /** OpenAPI path relative to the API prefix, e.g. "/users/{id}". */
  path: string;
  tags: string[];
  summary: string;
  description?: string;
  /** Default true: adds bearer security and 401/403 responses. */
  auth?: boolean;
  permissions?: PermissionKey[];
  request?: { body?: z.ZodType; query?: z.ZodObject; params?: z.ZodObject };
  /** Response data schema (wrapped in the success envelope). Omit for empty data. */
  response?: z.ZodType;
  paginated?: boolean;
  status?: 200 | 201 | 204;
  successDescription?: string;
  extraErrors?: Array<400 | 404 | 409 | 422 | 423 | 429>;
}

const errorDescriptions: Record<number, string> = {
  404: 'Resource not found',
  409: 'Conflict with existing data',
  423: 'Account locked',
};

/**
 * Registers an endpoint in the OpenAPI document using the same Zod schemas
 * that validate it, plus the standard envelope and error responses.
 */
export function documentRoute(options: DocumentRouteOptions): void {
  const auth = options.auth ?? true;
  const status = options.status ?? 200;

  const descriptionParts = [options.description];
  if (options.permissions?.length) {
    descriptionParts.push(
      `**Required permission:** ${options.permissions.map((p) => `\`${p}\``).join(', ')}`,
    );
  }

  const responses: RouteConfig['responses'] = {};
  if (status === 204) {
    responses[204] = { description: options.successDescription ?? 'No content' };
  } else {
    const data = options.response ?? emptyData;
    responses[status] = {
      description: options.successDescription ?? 'Success',
      content: {
        'application/json': {
          schema: options.paginated ? paginatedResponse(data) : successResponse(data),
        },
      },
    };
  }

  if (options.request?.body || options.request?.query || options.request?.params) {
    responses[422] = commonErrorResponses[422];
  }
  if (auth) {
    responses[401] = commonErrorResponses[401];
    responses[403] = commonErrorResponses[403];
  }
  for (const code of options.extraErrors ?? []) {
    responses[code] =
      code === 400 || code === 429
        ? commonErrorResponses[code]
        : { ...commonErrorResponses[400], description: errorDescriptions[code] ?? 'Error' };
  }
  responses[500] = commonErrorResponses[500];

  const request: RouteConfig['request'] = {};
  if (options.request?.params) request.params = options.request.params;
  if (options.request?.query) request.query = options.request.query;
  if (options.request?.body) {
    request.body = {
      content: { 'application/json': { schema: options.request.body } },
      required: true,
    };
  }

  const description = descriptionParts.filter(Boolean).join('\n\n');
  registry.registerPath({
    method: options.method,
    path: options.path,
    tags: options.tags,
    summary: options.summary,
    ...(description ? { description } : {}),
    ...(auth ? { security: [{ bearerAuth: [] }] } : {}),
    request,
    responses,
  });
}

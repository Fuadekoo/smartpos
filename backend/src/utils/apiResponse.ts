import type { Response } from 'express';

/**
 * Consistent response envelope for every endpoint.
 *
 *   success: { success: true,  message, data, meta? }
 *   error:   { success: false, error: { code, message, details?, requestId? } }
 */

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface SuccessBody<T> {
  success: true;
  message: string;
  data: T;
  meta?: Record<string, unknown>;
}

export interface ErrorBody {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId?: string;
  };
}

export function sendSuccess<T>(
  res: Response,
  data: T,
  options: { message?: string; statusCode?: number; meta?: Record<string, unknown> } = {},
): Response<SuccessBody<T>> {
  const body: SuccessBody<T> = {
    success: true,
    message: options.message ?? 'OK',
    data,
  };
  if (options.meta) body.meta = options.meta;
  return res.status(options.statusCode ?? 200).json(body);
}

export function sendCreated<T>(res: Response, data: T, message = 'Created successfully') {
  return sendSuccess(res, data, { message, statusCode: 201 });
}

export function sendPaginated<T>(
  res: Response,
  items: T[],
  pagination: PaginationMeta,
  message = 'OK',
): Response<SuccessBody<T[]>> {
  return sendSuccess(res, items, { message, meta: { pagination } });
}

export function sendNoContent(res: Response): Response {
  return res.status(204).send();
}

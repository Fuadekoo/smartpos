import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/utils/AppError.js';

describe('AppError', () => {
  it('carries status, code and details', () => {
    const error = AppError.unprocessable('INSUFFICIENT_STOCK', 'Not enough stock', {
      available: 2,
    });
    expect(error).toBeInstanceOf(Error);
    expect(error.statusCode).toBe(422);
    expect(error.code).toBe('INSUFFICIENT_STOCK');
    expect(error.details).toEqual({ available: 2 });
    expect(error.isOperational).toBe(true);
  });

  it('provides sensible factory defaults', () => {
    expect(AppError.notFound('Product').message).toBe('Product not found');
    expect(AppError.unauthorized().statusCode).toBe(401);
    expect(AppError.forbidden().statusCode).toBe(403);
    expect(AppError.conflict('duplicate').statusCode).toBe(409);
  });
});

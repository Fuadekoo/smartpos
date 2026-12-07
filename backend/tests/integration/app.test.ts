import express, { type Response } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../src/app.js';
import { errorHandler } from '../../src/middleware/errorHandler.js';
import { requestId } from '../../src/middleware/requestId.js';
import { validate, validated, type ValidatedRequest } from '../../src/middleware/validate.js';
import { AppError } from '../../src/utils/AppError.js';

const app = createApp();

describe('core app', () => {
  it('GET /health returns a liveness response', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('GET /api/v1/health returns the standard success envelope', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      success: true,
      message: 'Service is running',
      data: { status: 'ok', environment: 'test' },
    });
    expect(typeof res.body.data.uptimeSeconds).toBe('number');
  });

  it('sets security headers and hides the framework', async () => {
    const res = await request(app).get('/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toBeDefined();
  });

  it('generates a request id, or echoes a safe client-supplied one', async () => {
    const generated = await request(app).get('/health');
    expect(generated.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);

    const echoed = await request(app).get('/health').set('X-Request-Id', 'client-req-12345');
    expect(echoed.headers['x-request-id']).toBe('client-req-12345');

    const unsafe = await request(app).get('/health').set('X-Request-Id', '<script>x</script>');
    expect(unsafe.headers['x-request-id']).not.toBe('<script>x</script>');
  });

  it('returns a structured 404 for unknown routes', async () => {
    const res = await request(app).get('/api/v1/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({
      success: false,
      error: { code: 'ROUTE_NOT_FOUND', message: 'Route GET /api/v1/does-not-exist not found' },
    });
    expect(res.body.error.requestId).toBeDefined();
  });

  it('returns 400 for malformed JSON bodies', async () => {
    const res = await request(app)
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send('{"broken":');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });

  it('allows configured CORS origins and rejects others', async () => {
    const allowed = await request(app).get('/health').set('Origin', 'http://localhost:3000');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:3000');

    const blocked = await request(app).get('/health').set('Origin', 'http://evil.example');
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('FORBIDDEN');
  });

  it('exposes rate limit headers on API routes', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.headers['ratelimit-policy']).toBeDefined();
  });

  it('serves the OpenAPI document and Swagger UI', async () => {
    const spec = await request(app).get('/api/docs.json');
    expect(spec.status).toBe(200);
    expect(spec.body.openapi).toBe('3.1.0');
    expect(spec.body.paths['/health']).toBeDefined();
    expect(spec.body.components.securitySchemes.bearerAuth).toBeDefined();

    const ui = await request(app).get('/api/docs/');
    expect(ui.status).toBe(200);
    expect(ui.text).toContain('swagger-ui');
  });
});

describe('validate middleware + error handler', () => {
  const schemas = {
    body: z.object({ name: z.string().min(2), quantity: z.coerce.number().int().positive() }),
    query: z.object({ page: z.coerce.number().int().min(1).default(1) }),
    params: z.object({ id: z.uuid() }),
  };

  const testApp = express();
  testApp.use(requestId);
  testApp.use(express.json());
  const handler = (req: ValidatedRequest<typeof schemas>, res: Response) => {
    // Typed access: compile-time proof the parsed shapes flow through.
    const quantity: number = req.body.quantity;
    const page: number = req.query.page;
    res.json({ body: { ...req.body, quantity }, query: { page }, params: req.params });
  };
  testApp.post('/items/:id', ...validated(schemas, handler));
  testApp.post('/raw/:id', validate(schemas), (req, res) => {
    res.json({ query: req.query });
  });
  testApp.get('/boom', () => {
    throw new Error('unexpected failure');
  });
  testApp.get('/async-business-error', async () => {
    await Promise.resolve();
    throw AppError.unprocessable('INSUFFICIENT_STOCK', 'Not enough stock', { available: 1 });
  });
  testApp.use(errorHandler);

  const id = '3f1c2b7a-8d4e-4f6a-9b2c-1d3e5f7a9b0c';

  it('passes coerced, parsed data to the handler and strips unknown keys', async () => {
    const res = await request(testApp)
      .post(`/items/${id}?page=3`)
      .send({ name: 'Milk', quantity: '4', extra: 'stripped' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      body: { name: 'Milk', quantity: 4 },
      query: { page: 3 },
      params: { id },
    });
  });

  it('replaces Express 5 getter-based req.query with the parsed value', async () => {
    const res = await request(testApp)
      .post(`/raw/${id}?page=7`)
      .send({ name: 'Eggs', quantity: 1 });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ query: { page: 7 } });
  });

  it('reports every validation issue with its location', async () => {
    const res = await request(testApp).post('/items/not-a-uuid?page=0').send({ name: 'M' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    const locations = (res.body.error.details as Array<{ location: string; path: string }>).map(
      (d) => `${d.location}.${d.path}`,
    );
    expect(locations).toEqual(
      expect.arrayContaining(['params.id', 'query.page', 'body.name', 'body.quantity']),
    );
  });

  it('maps thrown AppErrors (including from async handlers) to status and code', async () => {
    const res = await request(testApp).get('/async-business-error');
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({
      code: 'INSUFFICIENT_STOCK',
      message: 'Not enough stock',
      details: { available: 1 },
    });
  });

  it('turns unexpected errors into a 500 envelope', async () => {
    const res = await request(testApp).get('/boom');
    expect(res.status).toBe(500);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('INTERNAL_SERVER_ERROR');
    expect(res.body.error.requestId).toBeDefined();
  });
});

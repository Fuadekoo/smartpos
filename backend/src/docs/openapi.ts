import { OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { env } from '../config/env.js';
import { registry } from './registry.js';

let cachedDocument: ReturnType<OpenApiGeneratorV31['generateDocument']> | undefined;

/**
 * Builds the OpenAPI document from everything registered on the registry.
 * Called after all routes are mounted; cached because it never changes at runtime.
 */
export function getOpenApiDocument() {
  cachedDocument ??= new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: {
      title: env.APP_NAME,
      version: process.env.npm_package_version ?? '1.0.0',
      description:
        'Supermarket Inventory Management & Point of Sale API. All monetary values are ' +
        'decimal strings; totals are always calculated server-side.',
    },
    servers: [{ url: env.API_PREFIX }],
  });
  return cachedDocument;
}

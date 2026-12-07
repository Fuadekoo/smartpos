/**
 * Guards against drift: every route must be in the OpenAPI document, and every
 * supported environment variable must be documented in .env.example.
 */
import { readFileSync } from 'node:fs';
import type { Router } from 'express';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { ENV_KEYS } from '../../src/config/env.js';
import { getOpenApiDocument } from '../../src/docs/openapi.js';
import { routeMounts } from '../../src/routes/index.js';

interface RouteLayer {
  route?: { path: string; methods: Record<string, boolean> };
}

/** Lists "METHOD /path" for every route registered on the mounted routers. */
function registeredRoutes(): string[] {
  const routes: string[] = [];
  for (const [mount, router] of routeMounts) {
    for (const layer of (router as Router & { stack: RouteLayer[] }).stack) {
      if (!layer.route) continue;
      const path = `${mount}${layer.route.path === '/' ? '' : layer.route.path}`.replace(
        /:(\w+)/g,
        '{$1}',
      );
      for (const [method, enabled] of Object.entries(layer.route.methods)) {
        if (enabled && method !== '_all') routes.push(`${method.toUpperCase()} ${path}`);
      }
    }
  }
  return routes;
}

describe('completeness', () => {
  it('documents every API route in OpenAPI', () => {
    createApp(); // ensures all route modules (and their docs) are loaded
    const doc = getOpenApiDocument();
    const documented = new Set(
      Object.entries(doc.paths ?? {}).flatMap(([path, ops]) =>
        Object.keys(ops ?? {}).map((m) => `${m.toUpperCase()} ${path}`),
      ),
    );
    const routes = registeredRoutes();
    expect(routes.length).toBeGreaterThan(150);
    expect(routes.filter((r) => !documented.has(r))).toEqual([]);
  });

  it('has no documented operations without a route', () => {
    const doc = getOpenApiDocument();
    const routes = new Set(registeredRoutes());
    const documented = Object.entries(doc.paths ?? {}).flatMap(([path, ops]) =>
      Object.keys(ops ?? {}).map((m) => `${m.toUpperCase()} ${path}`),
    );
    expect(documented.filter((d) => !routes.has(d))).toEqual([]);
  });

  it('lists every environment variable in .env.example', () => {
    const example = readFileSync(new URL('../../.env.example', import.meta.url), 'utf8');
    const documented = new Set(
      example
        .split(/\r?\n/)
        .map((line) => /^\s*#?\s*([A-Z][A-Z0-9_]+)=/.exec(line)?.[1])
        .filter(Boolean),
    );
    expect(ENV_KEYS.filter((key) => !documented.has(key))).toEqual([]);
  });
});

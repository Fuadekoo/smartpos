/**
 * The test database is derived from DATABASE_URL: same server and credentials,
 * database name + "_test" (supermarket → supermarket_test). A name that already
 * ends in "_test" is used as is (CI points DATABASE_URL straight at one).
 *
 * Database tests empty every table, so they must never run against real data.
 */
import { config } from 'dotenv';

export const TEST_SUFFIX = '_test';

export function databaseNameOf(url: string): string {
  return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
}

export function toTestDatabaseUrl(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  const name = databaseNameOf(databaseUrl);
  if (!name) throw new Error('DATABASE_URL has no database name');
  if (!name.endsWith(TEST_SUFFIX)) url.pathname = `/${encodeURIComponent(name + TEST_SUFFIX)}`;
  return url.toString();
}

/** Test database URL, or null when no DATABASE_URL is configured (DB tests are skipped). */
export function resolveTestDatabaseUrl(): string | null {
  const fileEnv = config({ quiet: true }).parsed ?? {};
  const databaseUrl = process.env.DATABASE_URL ?? fileEnv.DATABASE_URL;
  return databaseUrl ? toTestDatabaseUrl(databaseUrl) : null;
}

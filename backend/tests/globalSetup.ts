/**
 * Runs once before the test run: brings the test database up to date with the
 * migrations (Prisma creates the database if it doesn't exist yet), so it never
 * lags behind the schema and needs no manual setup.
 */
import { execSync } from 'node:child_process';
import { databaseNameOf, resolveTestDatabaseUrl } from './testDatabase.js';

export default function setup(): void {
  const url = resolveTestDatabaseUrl();
  if (!url) {
    console.warn('DATABASE_URL is not set: database tests will be skipped.');
    return;
  }
  try {
    execSync('npx prisma migrate deploy', {
      env: { ...process.env, DATABASE_URL: url },
      stdio: 'pipe',
    });
  } catch (error) {
    const output = error as { stdout?: Buffer; stderr?: Buffer };
    console.error(`${output.stdout ?? ''}${output.stderr ?? ''}`);
    throw new Error(`Could not migrate the test database "${databaseNameOf(url)}"`);
  }
}

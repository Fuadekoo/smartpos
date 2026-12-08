import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveTestDatabaseUrl } from './testDatabase.js';

// Tests use DATABASE_URL's server with a separate "<name>_test" database,
// never the database itself (see tests/testDatabase.ts).
const testDatabaseUrl = resolveTestDatabaseUrl();

// Deterministic test environment, set before any app module is imported.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL =
  testDatabaseUrl ?? 'postgresql://postgres:postgres@localhost:5432/supermarket_test';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-that-is-at-least-32-characters';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-that-is-at-least-32-characters';
process.env.CORS_ORIGINS = 'http://localhost:3000';
process.env.RATE_LIMIT_MAX = '1000';
process.env.AUTH_RATE_LIMIT_MAX = '1000';
process.env.BCRYPT_SALT_ROUNDS = '4'; // fast hashing in tests only (production enforces >= 10)
process.env.LOG_SQL = 'false';
// Fixed key for encrypting payment secrets saved in the test database.
process.env.SETTINGS_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
process.env.SWAGGER_ENABLED = 'true';
process.env.LOG_LEVEL = 'error';
// Uploaded files go to a throwaway folder, never the real data folder.
process.env.DATA_DIR = join(tmpdir(), `supermarket-test-data-${process.pid}`);
/** Database-backed suites run only when DATABASE_URL is configured. */
process.env.HAS_TEST_DATABASE = testDatabaseUrl ? 'true' : 'false';

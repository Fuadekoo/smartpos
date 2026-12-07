import { describe, expect, it } from 'vitest';
import { databaseNameOf, toTestDatabaseUrl } from '../testDatabase.js';

describe('test database URL', () => {
  it('appends _test to the database name and keeps everything else', () => {
    const url = toTestDatabaseUrl(
      'postgresql://user:p%40ss@db.local:5433/supermarket?schema=public',
    );
    expect(url).toBe('postgresql://user:p%40ss@db.local:5433/supermarket_test?schema=public');
    expect(databaseNameOf(url)).toBe('supermarket_test');
  });

  it('uses a database that is already a test database as is', () => {
    const url = 'postgresql://postgres:postgres@localhost:5432/supermarket_test?schema=public';
    expect(toTestDatabaseUrl(url)).toBe(url);
  });

  it('never returns the original (real) database', () => {
    const real = 'postgresql://postgres:x@localhost:5432/shop';
    expect(databaseNameOf(toTestDatabaseUrl(real))).not.toBe('shop');
  });

  it('rejects a URL without a database name', () => {
    expect(() => toTestDatabaseUrl('postgresql://postgres:x@localhost:5432')).toThrow(
      /no database name/,
    );
  });
});

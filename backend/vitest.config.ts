import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // DB suites share one database; run files sequentially to avoid interference.
    fileParallelism: false,
    // Migrates the "<name>_test" database once per run.
    globalSetup: ['tests/globalSetup.ts'],
    setupFiles: ['tests/setup.ts'],
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/generated/**', 'src/server.ts', 'src/types/**'],
      reporter: ['text-summary', 'html'],
      reportsDirectory: 'coverage',
      // Fail CI if coverage drops below these levels.
      thresholds: { lines: 85, functions: 85, statements: 85, branches: 70 },
    },
  },
});

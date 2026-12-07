import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

export default defineConfig({
  // Every *.prisma file in this folder is part of the schema (split by domain).
  schema: 'prisma/schema',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: env('DATABASE_URL'),
  },
});

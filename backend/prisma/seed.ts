/**
 * Database seed (idempotent — safe to run repeatedly).
 *   npm run db:seed
 */
import { prisma } from '../src/config/database.js';
import { isProduction, sampleDataEnabled as sampleData } from '../src/config/env.js';
import { SYSTEM_ROLES } from '../src/constants/permissions.js';
import { seedSampleCatalog, seedSampleImages, seedSampleStock } from './seeds/catalog.seed.js';
import { seedRbac } from './seeds/rbac.seed.js';
import { seedReferenceData } from './seeds/reference.seed.js';
import { seedUsers } from './seeds/users.seed.js';

async function main(): Promise<void> {
  const out = (line: string) => process.stdout.write(`${line}\n`);

  out('Seeding roles and permissions...');
  const rbac = await seedRbac(prisma);
  out(
    `  roles created: ${rbac.created.length ? rbac.created.join(', ') : 'none (already present)'}`,
  );
  if (rbac.migratedLegacyUsers) {
    out(`  removed SUPER_ADMIN role; ${rbac.migratedLegacyUsers} user(s) moved to ADMIN`);
  }

  out('Seeding reference data (branch, units, taxes, expense categories, settings)...');
  const { mainBranchId } = await seedReferenceData(prisma);

  out(`Seeding users (${sampleData ? 'one per role' : 'administrator only'})...`);
  const seeded = await seedUsers(prisma, mainBranchId, { includeRoleUsers: sampleData });
  out('');
  out('  Role               Username     Email                              Status');
  out('  ─────────────────  ───────────  ─────────────────────────────────  ──────────────');
  for (const u of seeded.users) {
    out(
      `  ${u.role.padEnd(17)}  ${u.username.padEnd(11)}  ${u.email.padEnd(33)}  ${
        u.created ? 'created' : 'already exists'
      }`,
    );
  }
  if (seeded.users.some((u) => u.created)) {
    out('');
    out(
      isProduction
        ? `  New users: password "${seeded.password}" (administrator: SEED_ADMIN_PASSWORD).`
        : `  New users: password "${seeded.password}". Log in with the username or email.`,
    );
    if (seeded.mustChangePassword) out('  They must change it at first login.');
  }
  out('');

  if (sampleData) {
    out('Seeding sample catalog (set SEED_SAMPLE_DATA=false to skip)...');
    const catalog = await seedSampleCatalog(prisma);
    out(`  ${catalog.products} sample products ensured`);
    const pictures = await seedSampleImages(prisma);
    out(`  product pictures added to ${pictures.images} product(s)`);
    const admin = await prisma.user.findFirst({
      where: { role: { name: SYSTEM_ROLES.ADMIN } },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    if (admin) {
      const stock = await seedSampleStock(prisma, mainBranchId, admin.id);
      out(`  opening stock posted for ${stock.stocked} product(s)`);
    }
  }
  out('Seed complete.');
}

main()
  .catch((error: unknown) => {
    process.stderr.write(
      `Seed failed: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

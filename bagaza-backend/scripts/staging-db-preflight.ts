import { PrismaClient } from '@prisma/client';
import { assertStagingPreflightSafe } from './prisma-migration-gate.mjs';

const expected = assertStagingPreflightSafe(process.env);
const prisma = new PrismaClient();

type IdentityRow = {
  server_hostname: string;
  schema_name: string;
  db_user: string;
  mysql_version: string;
};

try {
  const [identity] = await prisma.$queryRaw<IdentityRow[]>`
    SELECT @@hostname AS server_hostname,
           DATABASE() AS schema_name,
           SUBSTRING_INDEX(CURRENT_USER(), '@', 1) AS db_user,
           VERSION() AS mysql_version
  `;
  if (!identity) throw new Error('identity');
  if (
    identity.schema_name !== expected.schema
    || identity.db_user !== expected.user
  ) throw new Error('identity');

  const actualServerHost = identity.server_hostname.toLowerCase().replace(/\.$/, '');
  const productionPatterns = (process.env.PRODUCTION_DATABASE_HOSTS ?? '').split(',').map((item) => item.trim().toLowerCase());
  if (productionPatterns.some((pattern) => {
    const base = pattern.startsWith('*.') ? pattern.slice(2) : pattern;
    return actualServerHost === base || actualServerHost.endsWith(`.${base}`);
  })) throw new Error('identity');

  const grants = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>('SHOW GRANTS');
  const grantSummary = grants.map((row) => {
    const grantText = String(Object.values(row)[0] ?? '');
    const match = /^GRANT\s+(.+?)\s+ON\s+/i.exec(grantText);
    return match?.[1]?.toUpperCase() ?? (grantText.startsWith('GRANT USAGE') ? 'USAGE' : 'UNRECOGNIZED');
  });

  const migrationTable = await prisma.$queryRaw<Array<{ table_count: bigint }>>`
    SELECT COUNT(*) AS table_count
    FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '_prisma_migrations'
  `;
  const hasMigrationTable = Number(migrationTable[0]?.table_count ?? 0n) > 0;
  const migrations = hasMigrationTable
    ? await prisma.$queryRaw<Array<{ migration_name: string; finished_at: Date | null; rolled_back_at: Date | null }>>`
        SELECT migration_name, finished_at, rolled_back_at
        FROM _prisma_migrations
        ORDER BY migration_name
      `
    : [];

  console.log(JSON.stringify({
    result: 'read_only_preflight_passed',
    target: { environment: expected.environment, approved_host: expected.host, port: expected.port, schema: identity.schema_name },
    server: { hostname: identity.server_hostname, user: identity.db_user, mysql_version: identity.mysql_version },
    grants: grantSummary,
    migration_state: hasMigrationTable ? migrations.map((row) => ({
      name: row.migration_name,
      finished: row.finished_at !== null,
      rolled_back: row.rolled_back_at !== null,
    })) : 'migration_table_absent',
  }, null, 2));
} catch {
  console.error('[staging-preflight] Identity/grant/migration-state verification failed. Database and credential details were suppressed.');
  process.exitCode = 2;
} finally {
  await prisma.$disconnect();
}

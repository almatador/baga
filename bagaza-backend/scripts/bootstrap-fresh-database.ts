import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import bcrypt from 'bcrypt';
import { PrismaClient } from '@prisma/client';
import { allPermissionNames, permissions } from '../src/core/security/permissions.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Reviewed fresh-install schema snapshot generated from prisma/schema.prisma.
 *
 * Replaying prisma/migrations + proposed files from zero is not valid because
 * the historical baseline already contains columns that a later migration adds
 * again. This snapshot matches the current schema (72 tables) and is used only
 * for an empty database; existing databases keep using their own reviewed
 * upgrade path. Proposed 005/005b tenancy files are intentionally not included
 * because the current schema/application has no tenant models or columns.
 */
export const FRESH_DB_SQL_FILES = ['prisma/bootstrap/fresh-install.sql'] as const;

type CliOptions = {
  mode: 'plan' | 'apply';
  withAdmin: boolean;
};

type BootstrapFile = {
  file: string;
  statements: string[];
};

/**
 * Splits a MySQL script into single statements without being confused by
 * quoted semicolons, quoted SQL literals, or -- / block comments.
 */
export function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let quote: "'" | '"' | '`' | null = null;
  let inLineComment = false;
  let inBlockComment = false;

  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index];
    const next = sql[index + 1];

    if (inLineComment) {
      if (char === '\n') {
        inLineComment = false;
        current += char;
      }
      continue;
    }

    if (inBlockComment) {
      if (char === '*' && next === '/') {
        inBlockComment = false;
        index += 1;
      }
      continue;
    }

    if (quote) {
      current += char;
      if (char === '\\' && quote !== '`' && index + 1 < sql.length) {
        current += sql[index + 1];
        index += 1;
        continue;
      }
      if (char === quote) {
        if (next === quote) {
          current += next;
          index += 1;
          continue;
        }
        quote = null;
      }
      continue;
    }

    if (char === '-' && next === '-' && (index + 2 >= sql.length || /\s/.test(sql[index + 2]))) {
      inLineComment = true;
      index += 1;
      continue;
    }
    if (char === '/' && next === '*') {
      inBlockComment = true;
      index += 1;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char;
      current += char;
      continue;
    }
    if (char === ';') {
      const statement = current.trim();
      if (statement) statements.push(statement);
      current = '';
      continue;
    }
    current += char;
  }

  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

export function parseCliOptions(argv: string[]): CliOptions {
  let plan = false;
  let apply = false;
  let withAdmin = false;

  for (const arg of argv.slice(2)) {
    if (arg === '--plan') plan = true;
    else if (arg === '--apply') apply = true;
    else if (arg === '--with-admin') withAdmin = true;
    else throw new Error('Unsupported argument. Use --plan, --apply, or --with-admin.');
  }

  if (plan === apply) {
    throw new Error('Specify exactly one of --plan or --apply.');
  }
  if (withAdmin && !apply) {
    throw new Error('--with-admin requires --apply.');
  }
  return { mode: apply ? 'apply' : 'plan', withAdmin };
}

export function extractCreatedTableNames(statements: string[]): string[] {
  const names: string[] = [];
  for (const statement of statements) {
    const match = statement.match(/^CREATE TABLE(?:\s+IF NOT EXISTS)?\s+`?([A-Za-z0-9_]+)`?/i);
    if (match) names.push(match[1]);
  }
  return names;
}

function loadPlan(): BootstrapFile[] {
  return FRESH_DB_SQL_FILES.map((file) => {
    const sql = readFileSync(path.join(ROOT, file), 'utf8');
    const statements = splitSqlStatements(sql);
    if (statements.length === 0) {
      throw new Error(`No SQL statements found in ${file}.`);
    }
    return { file, statements };
  });
}

async function assertEmptyDatabase(prisma: PrismaClient): Promise<void> {
  const rows = await prisma.$queryRawUnsafe<Array<{ table_count: bigint | number }>>(
    'SELECT COUNT(*) AS table_count FROM information_schema.tables WHERE table_schema = DATABASE()',
  );
  const tableCount = Number(rows[0]?.table_count ?? -1);
  if (!Number.isSafeInteger(tableCount) || tableCount < 0) {
    throw new Error('Unable to verify that the target schema is empty.');
  }
  if (tableCount > 0) {
    throw new Error('Refusing to bootstrap: the target schema is not empty.');
  }
}

async function applyPlan(prisma: PrismaClient, plan: BootstrapFile[]): Promise<void> {
  for (const { file, statements } of plan) {
    for (let index = 0; index < statements.length; index += 1) {
      try {
        await prisma.$executeRawUnsafe(statements[index]);
      } catch (error) {
        const code =
          typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code?: unknown }).code ?? 'unknown')
            : 'unknown';
        throw new Error(
          `Bootstrap failed at ${file} statement ${index + 1} (Prisma code ${code}). Inspect the database state; do not rerun blindly.`,
        );
      }
    }
    console.log(`[bootstrap] applied ${file} (${statements.length} statements)`);
  }
}

async function verifySchema(prisma: PrismaClient, plan: BootstrapFile[]): Promise<void> {
  const expected = new Set<string>();
  for (const { statements } of plan) {
    for (const table of extractCreatedTableNames(statements)) expected.add(table);
  }

  const rows = await prisma.$queryRawUnsafe<Array<{ table_name: string }>>(
    'SELECT TABLE_NAME AS table_name FROM information_schema.tables WHERE table_schema = DATABASE()',
  );
  const actual = new Set(rows.map((row) => row.table_name));
  const missing = [...expected].filter((table) => !actual.has(table));
  const unexpected = [...actual].filter((table) => !expected.has(table));

  if (missing.length > 0 || unexpected.length > 0) {
    throw new Error(
      `Schema verification failed: ${missing.length} expected tables missing, ${unexpected.length} unexpected tables.`,
    );
  }
  console.log(`[bootstrap] verified ${actual.size} tables.`);
}

async function seedAdmin(prisma: PrismaClient): Promise<void> {
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!password || password.length < 16) {
    throw new Error('SEED_ADMIN_PASSWORD of at least 16 characters is required for --with-admin.');
  }
  const username = process.env.SEED_ADMIN_USERNAME?.trim() || 'admin';
  const email = process.env.SEED_ADMIN_EMAIL?.trim() || null;

  const roles: Record<string, string[]> = {
    admin: allPermissionNames(),
    delivery_agent: [permissions.deliveries.read, permissions.deliveries.update],
  };

  for (const name of allPermissionNames()) {
    await prisma.auth_permissions.upsert({
      where: { name },
      update: {},
      create: { name, description: `Auto-seeded permission: ${name}` },
    });
  }

  const allPermissions = await prisma.auth_permissions.findMany({
    select: { id: true, name: true },
  });
  const permissionId = new Map(allPermissions.map((item) => [item.name, item.id]));

  for (const [roleName, grants] of Object.entries(roles)) {
    const role = await prisma.auth_roles.upsert({
      where: { name: roleName },
      update: {},
      create: {
        name: roleName,
        description:
          roleName === 'admin'
            ? 'Full access to every BAGAZA operation'
            : 'Delivery agent — restricted to own assigned orders',
      },
    });
    for (const grant of grants) {
      const id = permissionId.get(grant);
      if (!id) continue;
      await prisma.auth_role_permissions.upsert({
        where: { role_id_permission_id: { role_id: role.id, permission_id: id } },
        update: {},
        create: { role_id: role.id, permission_id: id },
      });
    }
  }

  const existing = await prisma.auth_users.findUnique({ where: { username } });
  if (!existing) {
    const user = await prisma.auth_users.create({
      data: {
        username,
        email,
        password_hash: await bcrypt.hash(password, 12),
        status: 'active',
      },
    });
    const adminRole = await prisma.auth_roles.findUniqueOrThrow({ where: { name: 'admin' } });
    await prisma.auth_user_roles.create({
      data: { user_id: user.id, role_id: adminRole.id },
    });
    console.log(`[bootstrap] created admin user "${username}" with the admin role.`);
  } else {
    console.log(`[bootstrap] admin user "${username}" already exists; password unchanged.`);
  }
}

async function main(): Promise<void> {
  const options = parseCliOptions(process.argv);
  const plan = loadPlan();

  if (options.mode === 'plan') {
    for (const { file, statements } of plan) {
      console.log(`${file}: ${statements.length} statements`);
    }
    console.log('[bootstrap] plan only; no database connection was made.');
    return;
  }

  if (process.env.BAGAZA_FRESH_DB_BOOTSTRAP_APPROVED !== 'true') {
    throw new Error(
      'Set BAGAZA_FRESH_DB_BOOTSTRAP_APPROVED=true to approve the one-time empty-database bootstrap.',
    );
  }
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL must be supplied explicitly; implicit .env loading is not used.');
  }
  if (options.withAdmin) {
    const password = process.env.SEED_ADMIN_PASSWORD;
    if (!password || password.length < 16) {
      throw new Error('SEED_ADMIN_PASSWORD of at least 16 characters is required for --with-admin.');
    }
  }

  const prisma = new PrismaClient();
  try {
    await assertEmptyDatabase(prisma);
    await applyPlan(prisma, plan);
    await verifySchema(prisma, plan);
    if (options.withAdmin) {
      await seedAdmin(prisma);
    }
    console.log('[bootstrap] fresh database bootstrap completed.');
  } finally {
    await prisma.$disconnect();
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (invokedPath === import.meta.url) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Fresh database bootstrap failed.');
    process.exitCode = 1;
  });
}

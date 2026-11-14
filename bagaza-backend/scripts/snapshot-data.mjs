/**
 * Read-only safety snapshot of business data before applying migrations.
 * Writes JSON to backups/data-snapshot-<timestamp>.json (gitignored).
 * Run: node scripts/snapshot-data.mjs
 */
import { PrismaClient } from '@prisma/client';
import { writeFileSync, mkdirSync } from 'node:fs';

const prisma = new PrismaClient();

const TABLES = [
  'products',
  'product_images',
  'categories',
  'customers',
  'suppliers',
  'supplier_products',
  'supplier_orders',
  'supplier_payments',
  'supplier_debts',
  'orders',
  'invoices',
  'reservations',
  'whatsapp_groups',
  'whatsapp_settings',
  'conversation_settings',
  'conversation_state',
  'conversation_messages',
  'platform_targets',
  'distribution_jobs',
  'distribution_attempts',
  'faq',
  'responses',
  'customer_intents',
];

const snapshot = { takenAt: new Date().toISOString(), tables: {} };

for (const table of TABLES) {
  try {
    const rows = await prisma.$queryRawUnsafe(`SELECT * FROM \`${table}\``);
    snapshot.tables[table] = rows.map((row) =>
      Object.fromEntries(
        Object.entries(row).map(([k, v]) => [
          k,
          typeof v === 'bigint' ? v.toString() : v,
        ]),
      ),
    );
    console.log(`${table}: ${rows.length} rows`);
  } catch (error) {
    console.log(`${table}: skipped (${error.message})`);
  }
}

mkdirSync('backups', { recursive: true });
const file = `backups/data-snapshot-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
writeFileSync(file, JSON.stringify(snapshot, null, 2));
console.log(`\nSaved → ${file}`);
await prisma.$disconnect();

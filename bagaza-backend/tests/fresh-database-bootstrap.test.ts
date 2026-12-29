import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  FRESH_DB_SQL_FILES,
  extractCreatedTableNames,
  parseCliOptions,
  splitSqlStatements,
} from '../scripts/bootstrap-fresh-database.js';

describe('fresh database bootstrap', () => {
  it('uses only the reviewed fresh-install snapshot and excludes tenancy proposals', () => {
    expect(FRESH_DB_SQL_FILES).toEqual(['prisma/bootstrap/fresh-install.sql']);
    expect(FRESH_DB_SQL_FILES.join(' ')).not.toContain('005');
  });

  it('loads the bootstrap snapshot and extracts the expected 72-table schema', () => {
    const tables = new Set<string>();
    for (const file of FRESH_DB_SQL_FILES) {
      const statements = splitSqlStatements(readFileSync(file, 'utf8'));
      expect(statements.length).toBeGreaterThan(0);
      for (const table of extractCreatedTableNames(statements)) tables.add(table);
    }
    expect(tables.size).toBe(72);
    expect(tables.has('suppliers')).toBe(true);
    expect(tables.has('whatsapp_threads')).toBe(true);
    expect(tables.has('whatsapp_quick_replies')).toBe(true);
    expect(tables.has('whatsapp_worker_heartbeats')).toBe(true);
    expect(tables.has('tenants')).toBe(false);
    expect(tables.has('ai_generation_jobs')).toBe(false);
  });

  it('splits statements while stripping comments and preserving quoted semicolons', () => {
    const statements = splitSqlStatements(`
      -- header comment with 'quote
      CREATE TABLE \`a\` (\`id\` INT);
      INSERT INTO \`t\` VALUES ('a;b', 'it''s', 'escaped\\';still');
      /* block comment ; */
      ALTER TABLE \`a\` ADD COLUMN \`b\` INT;
    `);
    expect(statements).toEqual([
      'CREATE TABLE `a` (`id` INT)',
      "INSERT INTO `t` VALUES ('a;b', 'it''s', 'escaped\\';still')",
      'ALTER TABLE `a` ADD COLUMN `b` INT',
    ]);
  });

  it('requires an explicit single mode and gates admin seeding on apply', () => {
    expect(parseCliOptions(['node', 'script', '--plan'])).toEqual({ mode: 'plan', withAdmin: false });
    expect(parseCliOptions(['node', 'script', '--apply', '--with-admin'])).toEqual({
      mode: 'apply',
      withAdmin: true,
    });
    expect(() => parseCliOptions(['node', 'script'])).toThrow('Specify exactly one');
    expect(() => parseCliOptions(['node', 'script', '--plan', '--apply'])).toThrow('Specify exactly one');
    expect(() => parseCliOptions(['node', 'script', '--plan', '--with-admin'])).toThrow('requires --apply');
    expect(() => parseCliOptions(['node', 'script', '--apply', '--force'])).toThrow('Unsupported argument');
  });
});

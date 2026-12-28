import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (name: string) =>
  readFileSync(new URL(`../prisma/proposed-migrations/${name}`, import.meta.url), 'utf8');

const foundation = read('005_multi_tenancy_foundation.sql');
const foundationRollback = read('005_multi_tenancy_foundation.rollback.sql');
const forward = read('005b_multi_tenancy_uniques.sql');
const rollback = read('005b_multi_tenancy_uniques.rollback.sql');

function statements(sql: string): string[] {
  return sql
    .replace(/--[^\n]*/g, '')
    .split(';')
    .map((statement) =>
      statement
        .replace(/`/g, '')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean);
}

const scopedUniques = [
  ['customers', 'phone', 'uniq_customers_tenant_phone', ['tenant_id', 'phone']],
  ['auth_users', 'auth_users_username_key', 'uniq_auth_users_tenant_username', ['tenant_id', 'username']],
  ['auth_users', 'auth_users_email_key', 'uniq_auth_users_tenant_email', ['tenant_id', 'email']],
  ['auth_roles', 'auth_roles_name_key', 'uniq_auth_roles_tenant_name', ['tenant_id', 'name']],
  ['products', 'products_code_key', 'uniq_products_tenant_code', ['tenant_id', 'code']],
  ['product_variants', 'product_variants_sku_key', 'uniq_product_variants_tenant_sku', ['tenant_id', 'sku']],
  ['orders', 'orders_order_number_key', 'uniq_orders_tenant_order_number', ['tenant_id', 'order_number']],
  [
    'orders',
    'orders_legacy_reservation_id_key',
    'uniq_orders_tenant_legacy_reservation',
    ['tenant_id', 'legacy_reservation_id'],
  ],
  [
    'orders',
    'orders_idempotency_key_key',
    'uniq_orders_tenant_idempotency',
    ['tenant_id', 'idempotency_key'],
  ],
  ['invoices', 'invoice_number', 'uniq_invoices_tenant_invoice_number', ['tenant_id', 'invoice_number']],
  [
    'intent_keywords',
    'uniq_intent_keyword',
    'uniq_intent_keywords_tenant_type_keyword',
    ['tenant_id', 'intent_type', 'keyword'],
  ],
  [
    'responses',
    'uniq_response',
    'uniq_responses_tenant_stage_intent_platform',
    ['tenant_id', 'stage', 'intent_type', 'platform'],
  ],
  [
    'distribution_jobs',
    'uniq_idempotency',
    'uniq_distribution_jobs_tenant_idempotency',
    ['tenant_id', 'idempotency_key'],
  ],
  [
    'platform_targets',
    'uniq_platform_external',
    'uniq_platform_targets_tenant_platform_external',
    ['tenant_id', 'platform', 'external_id'],
  ],
  ['whatsapp_archive', 'chat_ref', 'uniq_whatsapp_archive_tenant_chat_ref', ['tenant_id', 'chat_ref']],
  [
    'whatsapp_groups',
    'uniq_whatsapp_groups_group_jid',
    'uniq_whatsapp_groups_tenant_group_jid',
    ['tenant_id', 'group_jid'],
  ],
  [
    'whatsapp_threads',
    'uniq_whatsapp_threads_chat_jid',
    'uniq_whatsapp_threads_tenant_chat_jid',
    ['tenant_id', 'chat_jid'],
  ],
  [
    'whatsapp_threads',
    'uniq_whatsapp_threads_phone',
    'uniq_whatsapp_threads_tenant_phone',
    ['tenant_id', 'phone'],
  ],
  [
    'whatsapp_messages',
    'uniq_whatsapp_messages_idempotency',
    'uniq_whatsapp_messages_tenant_idempotency',
    ['tenant_id', 'idempotency_key'],
  ],
  [
    'whatsapp_conversations',
    'whatsapp_conversations_phone_key',
    'uniq_whatsapp_conversations_tenant_phone',
    ['tenant_id', 'phone'],
  ],
  [
    'automation_rules',
    'uniq_automation_rules_key',
    'uniq_automation_rules_tenant_rule_key',
    ['tenant_id', 'rule_key'],
  ],
  [
    'automation_events',
    'uniq_automation_events_key',
    'uniq_automation_events_tenant_event_key',
    ['tenant_id', 'event_key'],
  ],
  [
    'automation_runs',
    'uniq_automation_runs_idempotency',
    'uniq_automation_runs_tenant_idempotency',
    ['tenant_id', 'idempotency_key'],
  ],
] as const;

describe('proposed multi-tenancy migrations', () => {
  it('creates the deterministic BAGAZA Legacy tenant and keeps proposals outside migrations', () => {
    expect(foundation).toContain("VALUES ('bagaza-legacy', 'BAGAZA Legacy', 'active');");
    expect(foundation).toContain('SET @legacy_tenant_id =');
    expect(foundation).toContain('005b_multi_tenancy_uniques.sql');
    expect(foundation).not.toMatch(/INSERT INTO `tenants`[^;]*\b1\b/);
    expect(foundationRollback).toContain('DROP TABLE `tenants`');
  });

  it('tenant-scopes colliding business uniques and their rollback counterparts', () => {
    const forwardStatements = statements(forward);
    const rollbackStatements = statements(rollback);

    for (const [table, oldName, newName, columns] of scopedUniques) {
      const added = `ALTER TABLE ${table} DROP INDEX ${oldName}, ADD UNIQUE KEY ${newName} (${columns.join(', ')})`;
      expect(forwardStatements, `forward: ${added}`).toContain(added);

      const restored = `ALTER TABLE ${table} DROP INDEX ${newName}, ADD UNIQUE KEY ${oldName} (${columns
        .slice(1)
        .join(', ')})`;
      expect(rollbackStatements, `rollback: ${restored}`).toContain(restored);
    }
  });

  it('moves conversation_settings to a composite primary key with a reversible rollback', () => {
    expect(statements(forward)).toContain(
      'ALTER TABLE conversation_settings DROP PRIMARY KEY, ADD PRIMARY KEY (tenant_id, key)',
    );
    expect(statements(rollback)).toContain(
      'ALTER TABLE conversation_settings DROP PRIMARY KEY, ADD PRIMARY KEY (key)',
    );
  });

  it('enforces one legacy whatsapp_settings row per tenant with duplicate preflight', () => {
    expect(forward).toContain('HAVING COUNT(*) > 1');
    expect(statements(forward)).toContain(
      'ALTER TABLE whatsapp_settings ADD UNIQUE KEY uniq_whatsapp_settings_tenant (tenant_id)',
    );
    expect(statements(rollback)).toContain(
      'ALTER TABLE whatsapp_settings DROP INDEX uniq_whatsapp_settings_tenant',
    );
  });

  it('keeps provider dedup, callback tokens and parent-key relation uniques global', () => {
    const globalIndexes = [
      'schema_migrations',
      'auth_sessions',
      'supplier_confirmations',
      'payment_intents',
      'whatsapp_messages_provider_id',
      'whatsapp_events',
      'whatsapp_thread_orders',
      'whatsapp_delivery_attempts',
      'conversation_state',
      'deliveries',
      'product_group_sends',
      'uniq_variant_color_size',
    ];
    const touchedIndexes = statements(forward)
      .filter((statement) => statement.includes('DROP INDEX') || statement.includes('DROP PRIMARY KEY'))
      .join('\n');

    for (const globalName of globalIndexes) {
      expect(touchedIndexes).not.toContain(globalName);
    }
    expect(forward).toContain('Intentionally NOT changed (global by design)');
  });

  it('marks forward and rollback proposals as not applied and warns about rollback collisions', () => {
    expect(forward).toContain('PROPOSED, NOT APPLIED');
    expect(rollback).toContain('PROPOSED, NOT APPLIED');
    expect(rollback).toContain('Rollback FAILS safely');
    expect(forward).toContain('MySQL DDL is not transactional across statements');
  });
});

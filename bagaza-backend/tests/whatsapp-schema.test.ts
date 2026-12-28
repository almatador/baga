import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const schema = readFileSync(new URL('../prisma/schema.prisma', import.meta.url), 'utf8');
const proposal = readFileSync(
  new URL('../prisma/proposed-migrations/004_whatsapp_inbox_outbox.sql', import.meta.url),
  'utf8',
);
const rollback = readFileSync(
  new URL('../prisma/proposed-migrations/004_whatsapp_inbox_outbox.rollback.sql', import.meta.url),
  'utf8',
);

describe('proposed WhatsApp persistence schema', () => {
  it('defines durable conversations, idempotent messages and provider event keys', () => {
    expect(schema).toContain('model whatsapp_threads');
    expect(schema).toContain('model whatsapp_thread_orders');
    expect(schema).toContain('model whatsapp_messages');
    expect(schema).toContain('@unique(map: "uniq_whatsapp_messages_provider_id")');
    expect(schema).toContain('@unique(map: "uniq_whatsapp_messages_idempotency")');
    expect(schema).toContain('@unique(map: "uniq_whatsapp_events_event_key")');
    expect(schema).toContain('lock_token');
    expect(schema).toContain('next_attempt_at');
  });

  it('keeps attempts uniquely ordered and retained messages protected by a foreign key', () => {
    expect(schema).toContain('model whatsapp_delivery_attempts');
    expect(schema).toContain('@unique([message_id, attempt_no], map: "uniq_whatsapp_delivery_attempt_message_attempt")');
    expect(schema).toContain('onDelete: Restrict, onUpdate: NoAction, map: "fk_whatsapp_delivery_attempts_message"');
  });

  it('keeps legacy events out of the new worker queue and aligns the message default', () => {
    expect(proposal).toContain("DEFAULT 'queued'");
    expect(proposal).toContain("SET `status` = 'processed', `processed_at` = COALESCE(`processed_at`, `created_at`);");
    expect(proposal).not.toContain('WHERE `processed_at` IS NOT NULL;');
  });

  it('marks the forward SQL as manual-local-only and the rollback destructive', () => {
    expect(proposal).toContain('applied manually to the local development database only');
    expect(proposal).toContain('NOT recorded in _prisma_migrations');
    expect(proposal).toContain('UNIQUE KEY `uniq_whatsapp_events_event_key`');
    expect(proposal).toContain('UNIQUE KEY `uniq_whatsapp_messages_idempotency`');
    expect(rollback).toContain('-- Proposed rollback, NOT APPLIED.');
    expect(rollback).toContain('This intentionally destroys inbox/outbox history.');
  });
});

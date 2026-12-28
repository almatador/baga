import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const schema = readFileSync('prisma/schema.prisma', 'utf8');
const forward = readFileSync('prisma/proposed-migrations/002_automation_rules.sql', 'utf8');
const rollback = readFileSync('prisma/proposed-migrations/002_automation_rules.rollback.sql', 'utf8');

function model(name: string): string {
  const match = schema.match(new RegExp(`model ${name} \\{([\\s\\S]*?)^\\}`, 'm'));
  if (!match) throw new Error(`Missing Prisma model ${name}`);
  return match[1];
}

describe('automation schema proposal (design-level only)', () => {
  it('defines the three durable rule, event, and run models', () => {
    expect(model('automation_rules')).toContain('status');
    expect(model('automation_events')).toContain('rule_set_snapshot');
    expect(model('automation_runs')).toContain('rule_snapshot');
  });

  it('keeps event fan-out delivery and rule execution attempts separate', () => {
    expect(model('automation_events')).toMatch(/delivery_attempts\s+Int/);
    expect(model('automation_events')).toMatch(/max_delivery_attempts\s+Int/);
    expect(model('automation_runs')).toMatch(/execution_attempts\s+Int/);
    expect(model('automation_runs')).toMatch(/max_attempts\s+Int/);
  });

  it('uses non-null deterministic-key storage and leases for both queues', () => {
    expect(model('automation_events')).toMatch(/event_key\s+String\s+@unique[\s\S]*@db\.Char\(64\)/);
    expect(model('automation_runs')).toMatch(/idempotency_key\s+String\s+@unique[\s\S]*@db\.Char\(64\)/);
    expect(model('automation_events')).toContain('lease_expires_at');
    expect(model('automation_runs')).toContain('lease_expires_at');
  });

  it('pins event-time rule revisions and preserves per-action state', () => {
    expect(model('automation_rules')).toContain('activation_generation');
    expect(model('automation_events')).toContain('rule_set_snapshot');
    expect(model('automation_runs')).toContain('rule_revision');
    expect(model('automation_runs')).toContain('action_states');
  });

  it('prevents cascade deletion of run history and proposes reverse-order rollback', () => {
    expect(model('automation_runs')).toMatch(/automation_events\s+@relation[\s\S]*onDelete: Restrict/);
    expect(model('automation_runs')).toMatch(/automation_rules\s+@relation[\s\S]*onDelete: Restrict/);
    expect(forward).toContain('CREATE TABLE `automation_events`');
    expect(forward).toContain('CREATE TABLE `automation_runs`');
    expect(rollback.indexOf('DROP TABLE `automation_runs`')).toBeLessThan(rollback.indexOf('DROP TABLE `automation_events`'));
    expect(rollback.indexOf('DROP TABLE `automation_events`')).toBeLessThan(rollback.indexOf('DROP TABLE `automation_rules`'));
  });
});

import { describe, expect, it } from 'vitest';
import {
  hasRetentionPolicy,
  normalizeRetentionPolicy,
  retentionCutoff,
  RetentionPolicyError,
  WHATSAPP_RETENTION_MAX_DAYS,
  type RetentionPolicyErrorCode,
} from '../src/domains/whatsapp/services/retention-policy.js';

function expectRetentionError(operation: () => unknown, code: RetentionPolicyErrorCode) {
  try {
    operation();
  } catch (error) {
    expect(error).toBeInstanceOf(RetentionPolicyError);
    expect((error as RetentionPolicyError).code).toBe(code);
    return error as RetentionPolicyError;
  }
  throw new Error(`Expected RetentionPolicyError(${code})`);
}

describe('WhatsApp retention policy helpers', () => {
  it('keeps everything when no policy is configured', () => {
    expect(normalizeRetentionPolicy(undefined)).toEqual({});
    expect(normalizeRetentionPolicy(null)).toEqual({});
    expect(normalizeRetentionPolicy({})).toEqual({});
    expect(
      normalizeRetentionPolicy({
        messageContentDays: undefined,
        deliveryMetadataDays: null,
        webhookMetadataDays: '',
      }),
    ).toEqual({});
    expect(normalizeRetentionPolicy({ messageContentDays: '   ' })).toEqual({});
    expect(hasRetentionPolicy({})).toBe(false);
  });

  it('normalizes valid configured categories independently', () => {
    expect(
      normalizeRetentionPolicy({
        messageContentDays: 30,
        deliveryMetadataDays: ' 90 ',
        webhookMetadataDays: WHATSAPP_RETENTION_MAX_DAYS,
      }),
    ).toEqual({
      messageContentDays: 30,
      deliveryMetadataDays: 90,
      webhookMetadataDays: WHATSAPP_RETENTION_MAX_DAYS,
    });
    expect(normalizeRetentionPolicy({ webhookMetadataDays: 7 })).toEqual({
      webhookMetadataDays: 7,
    });
    expect(hasRetentionPolicy({ webhookMetadataDays: 7 })).toBe(true);
  });

  it('rejects invalid retention durations with safe field errors', () => {
    for (const value of [0, -1, 1.5, WHATSAPP_RETENTION_MAX_DAYS + 1, '1.5', 'abc', true, Number.NaN]) {
      const error = expectRetentionError(
        () => normalizeRetentionPolicy({ deliveryMetadataDays: value }),
        'INVALID_RETENTION_DAYS',
      );
      expect(error.message).toContain('deliveryMetadataDays');
    }
  });

  it('computes cutoffs from validated dates and day counts without mutating input', () => {
    const now = new Date('2026-02-01T00:00:00.000Z');
    expect(retentionCutoff(now, 30).toISOString()).toBe('2026-01-02T00:00:00.000Z');
    expect(retentionCutoff(now, 1).toISOString()).toBe('2026-01-31T00:00:00.000Z');
    expect(retentionCutoff(now, WHATSAPP_RETENTION_MAX_DAYS)).toBeInstanceOf(Date);
    expect(now.toISOString()).toBe('2026-02-01T00:00:00.000Z');

    expectRetentionError(() => retentionCutoff(new Date('invalid'), 30), 'INVALID_DATE');
    expectRetentionError(
      () => retentionCutoff('2026-02-01' as unknown as Date, 30),
      'INVALID_DATE',
    );
    for (const days of [undefined, null, '', 0, -1, 1.5, WHATSAPP_RETENTION_MAX_DAYS + 1]) {
      expectRetentionError(() => retentionCutoff(now, days), 'INVALID_RETENTION_DAYS');
    }
  });
});

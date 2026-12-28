import { describe, expect, it } from 'vitest';
import {
  buildTemplateCatalog,
  CONTROL_CENTER_ENV_KEYS,
  defaultBusinessHours,
  envPresence,
  evaluateBusinessHours,
  findMatchingKeywordTrigger,
  isValidTimeHHMM,
  isValidTimezone,
  liveSendEnabled,
  normalizeBusinessHours,
  normalizeKeywordText,
  normalizeTemplateStatus,
  orderStatusMappingKey,
  precheckMedia,
  serviceWindowStatus,
  threadFilterWhere,
  workerHealthStatus,
  type KeywordTriggerLike,
} from '../src/domains/whatsapp/services/control-center.policy.js';

describe('WhatsApp Control Center policy', () => {
  it('computes the 24-hour customer service window and template requirement', () => {
    const now = new Date('2026-01-02T12:00:00.000Z');
    expect(serviceWindowStatus(null, now)).toEqual({
      state: 'no_inbound',
      within: false,
      template_required: true,
      expires_at: null,
      remaining_seconds: 0,
    });

    const open = serviceWindowStatus('2026-01-02T00:00:00.000Z', now);
    expect(open).toMatchObject({
      state: 'open',
      within: true,
      template_required: false,
      remaining_seconds: 43200,
    });
    expect(open.expires_at).toBe('2026-01-03T00:00:00.000Z');

    const lastSecond = serviceWindowStatus('2026-01-01T12:00:01.000Z', now);
    expect(lastSecond).toMatchObject({ state: 'open', remaining_seconds: 1, within: true });
    expect(serviceWindowStatus('2026-01-01T12:00:00.000Z', now)).toMatchObject({
      state: 'expired',
      within: false,
      template_required: true,
      remaining_seconds: 0,
    });
    expect(serviceWindowStatus('not-a-date', now).state).toBe('no_inbound');
  });

  it('maps inbox filter chips to additive Prisma filters', () => {
    expect(threadFilterWhere('all')).toEqual({});
    expect(threadFilterWhere('unread')).toEqual({ unread_count: { gt: 0 } });
    expect(threadFilterWhere('linked')).toEqual({ customer_id: { not: null } });
    expect(threadFilterWhere('unlinked')).toEqual({ customer_id: null });
    expect(threadFilterWhere('open')).toEqual({ status: 'open' });
    expect(threadFilterWhere('closed')).toEqual({ status: 'closed' });
    expect(threadFilterWhere('unknown')).toEqual({});
  });

  it('normalizes template statuses and maps order statuses to template slots', () => {
    expect(normalizeTemplateStatus('approved')).toBe('Approved');
    expect(normalizeTemplateStatus('APPROVED')).toBe('Approved');
    expect(normalizeTemplateStatus('PENDING')).toBe('Pending');
    expect(normalizeTemplateStatus('rejected')).toBe('Rejected');
    expect(normalizeTemplateStatus('DISABLED')).toBe('Rejected');
    expect(normalizeTemplateStatus(undefined)).toBe('Pending');

    expect(orderStatusMappingKey('confirmed')).toBe('order_confirmation');
    expect(orderStatusMappingKey('preparing')).toBe('shipped');
    expect(orderStatusMappingKey('ready')).toBe('shipped');
    expect(orderStatusMappingKey('out_for_delivery')).toBe('out_for_delivery');
    expect(orderStatusMappingKey('delivered')).toBe('delivered');
    expect(orderStatusMappingKey('cancelled')).toBe('cancelled');
    expect(orderStatusMappingKey('postponed')).toBe('postponed');
    expect(orderStatusMappingKey('draft')).toBeNull();
    expect(orderStatusMappingKey(null)).toBeNull();
  });

  it('merges env allowlisted templates with local/DB templates without claiming send readiness', () => {
    const catalog = buildTemplateCatalog({
      envTemplates: [
        { name: 'order_update', language: 'ar_EG' },
        { name: 'env_only', language: 'ar_EG' },
      ],
      dbTemplates: [
        {
          id: 1,
          name: 'order_update',
          language: 'ar_EG',
          status: 'APPROVED',
          category: 'UTILITY',
          source: 'meta',
          last_synced_at: new Date('2026-01-01T00:00:00.000Z'),
        },
        {
          id: 2,
          name: 'promo',
          language: 'ar_EG',
          status: 'pending',
          category: null,
          source: 'local',
          last_synced_at: null,
        },
        {
          id: 3,
          name: 'approved_local',
          language: 'ar_EG',
          status: 'Approved',
          category: null,
          source: 'local',
          last_synced_at: null,
        },
      ],
    });

    const byName = new Map(catalog.map((item) => [item.name, item]));
    expect(byName.get('order_update')).toMatchObject({
      id: 1,
      status: 'Approved',
      in_env_allowlist: true,
      send_ready: true,
      source: 'meta',
    });
    expect(byName.get('env_only')).toMatchObject({
      id: null,
      status: 'Approved',
      in_env_allowlist: true,
      send_ready: true,
      source: 'env',
    });
    expect(byName.get('promo')).toMatchObject({
      status: 'Pending',
      in_env_allowlist: false,
      send_ready: false,
    });
    expect(byName.get('approved_local')).toMatchObject({
      status: 'Approved',
      in_env_allowlist: false,
      send_ready: false,
    });
    expect(catalog.map((item) => item.name)).toEqual([
      'approved_local',
      'env_only',
      'order_update',
      'promo',
    ]);
  });

  it('validates and evaluates business hours in a timezone', () => {
    expect(isValidTimeHHMM('09:30')).toBe(true);
    expect(isValidTimeHHMM('24:00')).toBe(false);
    expect(isValidTimeHHMM('9:30')).toBe(false);
    expect(isValidTimezone('Africa/Cairo')).toBe(true);
    expect(isValidTimezone('Invalid/Zone')).toBe(false);

    const defaults = defaultBusinessHours();
    expect(defaults).toHaveLength(7);
    expect(defaults.every((day) => day.enabled && day.open === '10:00' && day.close === '22:00')).toBe(true);

    const normalized = normalizeBusinessHours([
      { day: 1, enabled: true, open: '08:00', close: '16:00' },
      { day: 9, enabled: true, open: '08:00', close: '16:00' },
      { day: 2, enabled: true, open: 'bad', close: '16:00' },
    ]);
    expect(normalized).toHaveLength(7);
    expect(normalized[1]).toEqual({ day: 1, enabled: true, open: '08:00', close: '16:00' });
    expect(normalized[0].enabled).toBe(false);
    expect(normalizeBusinessHours(null)).toEqual(defaults);

    const mondayNoonUtc = new Date('2026-01-05T12:00:00.000Z');
    expect(evaluateBusinessHours(mondayNoonUtc, defaults, 'UTC')).toMatchObject({
      within: true,
      local_day: 1,
      local_time: '12:00',
    });
    expect(evaluateBusinessHours(new Date('2026-01-05T23:00:00.000Z'), defaults, 'UTC').within).toBe(false);
    expect(evaluateBusinessHours(new Date('2026-01-05T10:00:00.000Z'), defaults, 'UTC').within).toBe(true);
    expect(evaluateBusinessHours(new Date('2026-01-05T22:00:00.000Z'), defaults, 'UTC').within).toBe(false);
    expect(evaluateBusinessHours(new Date('2026-01-04T12:00:00.000Z'), defaults, 'Africa/Cairo')).toMatchObject({
      local_day: 0,
      local_time: '14:00',
      within: true,
    });
    expect(evaluateBusinessHours(mondayNoonUtc, defaults, 'Invalid/Zone').within).toBe(false);
  });

  it('matches Arabic keyword triggers with normalization and priority ordering', () => {
    expect(normalizeKeywordText('  الشَّحْن  ')).toBe('الشحن');
    expect(normalizeKeywordText('أوردر')).toBe('اوردر');
    expect(normalizeKeywordText('شحنة')).toBe('شحنه');
    expect(normalizeKeywordText('سعر ١٢٣')).toBe('سعر 123');
    expect(normalizeKeywordText('عـــرض خاص')).toBe('عرض خاص');

    const triggers: KeywordTriggerLike[] = [
      {
        id: 1,
        keyword: 'شحن',
        match_type: 'contains',
        reply_type: 'text',
        reply_text: 'الشحن 50 جنيه',
        template_name: null,
        template_language: null,
        is_active: true,
        priority: 1,
      },
      {
        id: 2,
        keyword: 'سعر',
        match_type: 'exact',
        reply_type: 'text',
        reply_text: 'أرسل كود المنتج',
        template_name: null,
        template_language: null,
        is_active: true,
        priority: 5,
      },
      {
        id: 3,
        keyword: 'أوردر',
        match_type: 'starts_with',
        reply_type: 'template',
        reply_text: null,
        template_name: 'order_status',
        template_language: 'ar_EG',
        is_active: true,
        priority: 10,
      },
      {
        id: 4,
        keyword: 'شحن',
        match_type: 'contains',
        reply_type: 'template',
        reply_text: null,
        template_name: null,
        template_language: null,
        is_active: true,
        priority: 99,
      },
      {
        id: 5,
        keyword: 'سعر',
        match_type: 'exact',
        reply_type: 'text',
        reply_text: 'غير نشط',
        template_name: null,
        template_language: null,
        is_active: false,
        priority: 100,
      },
    ];

    expect(findMatchingKeywordTrigger('متى الشحن؟', triggers)?.id).toBe(1);
    expect(findMatchingKeywordTrigger('سعر', triggers)?.id).toBe(2);
    expect(findMatchingKeywordTrigger('السعر', triggers)).toBeNull();
    expect(findMatchingKeywordTrigger('أوردر جديد', triggers)).toMatchObject({
      id: 3,
      reply_type: 'template',
      template_name: 'order_status',
    });
    // A template trigger without a configured template is skipped.
    expect(findMatchingKeywordTrigger('عايز شحن', [
      triggers[3],
      triggers[0],
    ])?.id).toBe(1);
    expect(findMatchingKeywordTrigger('   ', triggers)).toBeNull();
  });

  it('reports only env presence, never values', () => {
    expect(envPresence({})).toEqual(
      CONTROL_CENTER_ENV_KEYS.map((key) => ({ key, status: 'missing' })),
    );
    expect(envPresence({
      META_APP_SECRET: 'secret-app',
      META_WEBHOOK_VERIFY_TOKEN: 'secret-verify',
      WHATSAPP_META_ACCESS_TOKEN: 'secret-token',
      WHATSAPP_META_WABA_ID: 'waba',
      WHATSAPP_META_PHONE_NUMBER_ID: 'phone',
      WHATSAPP_LIVE_SEND_ENABLED: 'TRUE',
    })).toEqual(CONTROL_CENTER_ENV_KEYS.map((key) => ({ key, status: 'configured' })));
    expect(envPresence({ WHATSAPP_META_ACCESS_TOKEN: '   ' })[2]).toEqual({
      key: 'WHATSAPP_META_ACCESS_TOKEN',
      status: 'missing',
    });
    expect(liveSendEnabled({ WHATSAPP_LIVE_SEND_ENABLED: 'true' })).toBe(true);
    expect(liveSendEnabled({ WHATSAPP_LIVE_SEND_ENABLED: 'TRUE ' })).toBe(true);
    expect(liveSendEnabled({ WHATSAPP_LIVE_SEND_ENABLED: 'false' })).toBe(false);
    expect(liveSendEnabled({})).toBe(false);
  });

  it('reuses media-policy descriptor validation for attachment prechecks', () => {
    expect(precheckMedia({ mimeType: 'image/PNG; charset=binary', sizeBytes: 2048 })).toEqual({
      ok: true,
      mime_type: 'image/png',
      extension: 'png',
      size_bytes: 2048,
    });
    expect(precheckMedia({ mimeType: 'text/html', sizeBytes: 10 })).toEqual({
      ok: false,
      code: 'unsupported_media_type',
    });
    expect(precheckMedia({ mimeType: 'image/jpeg', sizeBytes: 0 })).toEqual({
      ok: false,
      code: 'empty_media',
    });
    expect(precheckMedia({ mimeType: 'image/jpeg', sizeBytes: 16 * 1024 * 1024 + 1 })).toEqual({
      ok: false,
      code: 'media_too_large',
    });
  });

  it('derives worker health honestly from an optional heartbeat', () => {
    const now = new Date('2026-01-02T12:00:00.000Z');
    expect(workerHealthStatus(null, now)).toBe('not_tracked');
    expect(workerHealthStatus(new Date('2026-01-02T11:59:30.000Z'), now)).toBe('alive');
    expect(workerHealthStatus(new Date('2026-01-02T11:58:29.000Z'), now)).toBe('stale');
    expect(workerHealthStatus(new Date('2026-01-02T11:59:30.000Z'), now, 10_000)).toBe('stale');
  });
});

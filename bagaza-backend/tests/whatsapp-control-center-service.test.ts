import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    whatsapp_automation_settings: { findFirst: vi.fn() },
    whatsapp_keyword_triggers: { findMany: vi.fn() },
    whatsapp_threads: { findFirst: vi.fn() },
    whatsapp_messages: { create: vi.fn() },
  },
}));

vi.mock('../src/core/database/index.js', () => ({ prisma: prismaMock }));

import {
  automationSettingsView,
  defaultAutomationSettings,
  queueAutomationTemplate,
  resolveAutomationDecision,
} from '../src/domains/whatsapp/services/control-center.service.js';

const settingsRow = {
  welcome_enabled: true,
  welcome_message: 'أهلًا بك في بجازة',
  out_of_hours_enabled: true,
  out_of_hours_message: 'نحن خارج ساعات العمل',
  business_hours: [
    { day: 0, enabled: true, open: '10:00', close: '22:00' },
    { day: 1, enabled: true, open: '10:00', close: '22:00' },
    { day: 2, enabled: true, open: '10:00', close: '22:00' },
    { day: 3, enabled: true, open: '10:00', close: '22:00' },
    { day: 4, enabled: true, open: '10:00', close: '22:00' },
    { day: 5, enabled: true, open: '10:00', close: '22:00' },
    { day: 6, enabled: true, open: '10:00', close: '22:00' },
  ],
  timezone: 'UTC',
  order_status_notifications_enabled: true,
};

const textTrigger = {
  id: 1,
  keyword: 'شحن',
  match_type: 'contains',
  reply_type: 'text',
  reply_text: 'الشحن 50 جنيه',
  template_name: null,
  template_language: null,
  is_active: true,
  priority: 5,
};

const templateTrigger = {
  id: 2,
  keyword: 'أوردر',
  match_type: 'starts_with',
  reply_type: 'template',
  reply_text: null,
  template_name: 'order_status',
  template_language: 'ar_EG',
  is_active: true,
  priority: 10,
};

describe('WhatsApp Control Center automation service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.whatsapp_automation_settings.findFirst.mockResolvedValue(null);
    prismaMock.whatsapp_keyword_triggers.findMany.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('builds default and normalized automation settings views', () => {
    expect(defaultAutomationSettings()).toMatchObject({
      welcome_enabled: false,
      out_of_hours_enabled: false,
      timezone: 'Africa/Cairo',
      order_status_notifications_enabled: true,
    });
    expect(defaultAutomationSettings().business_hours).toHaveLength(7);

    const view = automationSettingsView({
      ...settingsRow,
      business_hours: [{ day: 1, enabled: true, open: '09:00', close: '17:00' }],
    });
    expect(view).toMatchObject({
      welcome_enabled: true,
      welcome_message: 'أهلًا بك في بجازة',
      out_of_hours_enabled: true,
      out_of_hours_message: 'نحن خارج ساعات العمل',
      timezone: 'UTC',
      order_status_notifications_enabled: true,
    });
    expect(view.business_hours).toHaveLength(7);
    expect(view.business_hours[1]).toEqual({
      day: 1,
      enabled: true,
      open: '09:00',
      close: '17:00',
    });
    expect(automationSettingsView({
      ...settingsRow,
      business_hours: null as unknown as Prisma.JsonValue,
    }).business_hours).toHaveLength(7);
  });

  it('prefers a matching keyword trigger over out-of-hours and welcome messages', async () => {
    prismaMock.whatsapp_automation_settings.findFirst.mockResolvedValue(settingsRow);
    prismaMock.whatsapp_keyword_triggers.findMany.mockResolvedValue([textTrigger, templateTrigger]);

    const textDecision = await resolveAutomationDecision({
      text: 'متى الشحن؟',
      isGreeting: true,
      now: new Date('2026-01-05T23:00:00.000Z'),
    });
    expect(textDecision).toEqual({
      type: 'text',
      text: 'الشحن 50 جنيه',
      source: 'keyword',
      trigger_id: 1,
    });

    const templateDecision = await resolveAutomationDecision({
      text: 'أوردر جديد',
      isGreeting: false,
      now: new Date('2026-01-05T12:00:00.000Z'),
    });
    expect(templateDecision).toEqual({
      type: 'template',
      name: 'order_status',
      language: 'ar_EG',
      source: 'keyword',
      trigger_id: 2,
    });
  });

  it('sends the out-of-hours message only outside business hours and welcome only for greetings', async () => {
    prismaMock.whatsapp_automation_settings.findFirst.mockResolvedValue(settingsRow);

    const afterHours = await resolveAutomationDecision({
      text: 'مرحبا',
      isGreeting: true,
      now: new Date('2026-01-05T23:00:00.000Z'),
    });
    expect(afterHours).toEqual({
      type: 'text',
      text: 'نحن خارج ساعات العمل',
      source: 'out_of_hours',
    });

    const greeting = await resolveAutomationDecision({
      text: 'مرحبا',
      isGreeting: true,
      now: new Date('2026-01-05T12:00:00.000Z'),
    });
    expect(greeting).toEqual({
      type: 'text',
      text: 'أهلًا بك في بجازة',
      source: 'welcome',
    });

    const nonGreeting = await resolveAutomationDecision({
      text: 'استفسار عام',
      isGreeting: false,
      now: new Date('2026-01-05T12:00:00.000Z'),
    });
    expect(nonGreeting).toBeNull();
  });

  it('returns null when 006 tables or queries are unavailable so the legacy bot can continue', async () => {
    prismaMock.whatsapp_automation_settings.findFirst.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('missing table', {
        code: 'P2021',
        clientVersion: 'test',
      }),
    );
    await expect(resolveAutomationDecision({ text: 'شحن', isGreeting: false })).resolves.toBeNull();
  });

  it('queues template auto-replies through the outbox and swallows storage failures', async () => {
    prismaMock.whatsapp_threads.findFirst.mockResolvedValue({
      id: 8,
      customer_id: 7,
      phone: '+201012345678',
    });
    prismaMock.whatsapp_messages.create.mockResolvedValue({ id: 40 });

    await expect(queueAutomationTemplate({
      phone: '+201012345678',
      chatJid: '201012345678@s.whatsapp.net',
      name: 'order_status',
      language: 'ar_EG',
    })).resolves.toBe(true);
    expect(prismaMock.whatsapp_threads.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { OR: [{ phone: '+201012345678' }, { chat_jid: '201012345678@s.whatsapp.net' }] },
    }));
    const createArgs = prismaMock.whatsapp_messages.create.mock.calls[0]?.[0]?.data;
    expect(createArgs).toMatchObject({
      thread_id: 8,
      customer_id: 7,
      phone: '+201012345678',
      message: 'قالب WhatsApp: order_status',
      message_type: 'template',
      sender: 'bot',
      direction: 'outbound',
      status: 'queued',
      metadata: {
        kind: 'keyword_trigger',
        template: { name: 'order_status', language: 'ar_EG', components: [] },
      },
    });
    expect(createArgs.idempotency_key).toMatch(/^auto-tpl:\+201012345678:/);

    prismaMock.whatsapp_threads.findFirst.mockResolvedValue(null);
    await expect(queueAutomationTemplate({
      phone: '+201012345678',
      chatJid: '201012345678@s.whatsapp.net',
      name: 'order_status',
      language: 'ar_EG',
    })).resolves.toBe(false);

    prismaMock.whatsapp_threads.findFirst.mockResolvedValue({
      id: 8,
      customer_id: 7,
      phone: '+201012345678',
    });
    prismaMock.whatsapp_messages.create.mockRejectedValue(new Error('db down'));
    await expect(queueAutomationTemplate({
      phone: '+201012345678',
      chatJid: '201012345678@s.whatsapp.net',
      name: 'order_status',
      language: 'ar_EG',
    })).resolves.toBe(false);
  });
});

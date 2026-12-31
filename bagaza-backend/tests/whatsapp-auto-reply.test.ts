import type { Prisma } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    whatsapp_messages: {
      count: vi.fn(),
      findUnique: vi.fn(),
      upsert: vi.fn(),
    },
    whatsapp_automation_settings: { findFirst: vi.fn() },
    whatsapp_keyword_triggers: { findMany: vi.fn() },
    customers: { findFirst: vi.fn() },
    orders: { findFirst: vi.fn() },
    products: { findMany: vi.fn() },
  },
}));

vi.mock('../src/core/database/index.js', () => ({ prisma: prismaMock }));

import {
  autoReplyIdempotencyKey,
  detectCustomerIntent,
  planInboundAutoReply,
  queueInboundAutoReply,
} from '../src/domains/whatsapp/services/auto-reply.service.js';

const db = prismaMock as unknown as Prisma.TransactionClient;
const now = new Date('2026-01-05T12:00:00.000Z');

const settingsRow = {
  welcome_enabled: true,
  welcome_message: 'أهلًا بك في بجازة',
  out_of_hours_enabled: true,
  out_of_hours_message: 'نحن خارج ساعات العمل',
  business_hours: Array.from({ length: 7 }, (_, day) => ({
    day,
    enabled: true,
    open: '10:00',
    close: '22:00',
  })),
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

describe('WhatsApp inbound auto replies', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.whatsapp_messages.count.mockResolvedValue(0);
    prismaMock.whatsapp_messages.findUnique.mockResolvedValue(null);
    prismaMock.whatsapp_messages.upsert.mockResolvedValue({ id: 40 });
    prismaMock.whatsapp_automation_settings.findFirst.mockResolvedValue(null);
    prismaMock.whatsapp_keyword_triggers.findMany.mockResolvedValue([]);
    prismaMock.customers.findFirst.mockResolvedValue(null);
    prismaMock.orders.findFirst.mockResolvedValue(null);
    prismaMock.products.findMany.mockResolvedValue([]);
  });

  afterEach(() => vi.clearAllMocks());

  it('detects the legacy customer intents used by the fallback bot', () => {
    expect(detectCustomerIntent('السلام عليكم')).toBe('greeting');
    expect(detectCustomerIntent('بكام الشنطة؟')).toBe('price');
    expect(detectCustomerIntent('عندي شكوى')).toBe('complaint');
    expect(detectCustomerIntent('رسالة غريبة')).toBe('unknown');
  });

  it('plans the legacy greeting reply when no Control Center automation matches', async () => {
    const plan = await planInboundAutoReply({
      text: 'السلام عليكم',
      phone: '+201012345678',
      now,
      db,
    });

    expect(plan).toMatchObject({ type: 'text', reason: 'intent:greeting' });
    if (plan.type === 'text') expect(plan.text).toContain('BAGAZA');
    expect(prismaMock.whatsapp_messages.upsert).not.toHaveBeenCalled();
  });

  it('prefers a matching keyword trigger over the legacy intent reply', async () => {
    prismaMock.whatsapp_automation_settings.findFirst.mockResolvedValue(settingsRow);
    prismaMock.whatsapp_keyword_triggers.findMany.mockResolvedValue([textTrigger, templateTrigger]);

    const plan = await planInboundAutoReply({
      text: 'متى الشحن؟',
      phone: '+201012345678',
      now,
      db,
    });

    expect(plan).toEqual({
      type: 'text',
      text: 'الشحن 50 جنيه',
      reason: 'automation:keyword',
    });
  });

  it('plans a template decision for a template keyword trigger', async () => {
    prismaMock.whatsapp_automation_settings.findFirst.mockResolvedValue(settingsRow);
    prismaMock.whatsapp_keyword_triggers.findMany.mockResolvedValue([textTrigger, templateTrigger]);

    const plan = await planInboundAutoReply({
      text: 'أوردر جديد',
      phone: '+201012345678',
      now,
      db,
    });

    expect(plan).toEqual({
      type: 'template',
      name: 'order_status',
      language: 'ar_EG',
      reason: 'automation:keyword_template',
    });
  });

  it('suppresses replies when the bot rate limit is reached', async () => {
    prismaMock.whatsapp_messages.count.mockResolvedValue(20);

    const plan = await planInboundAutoReply({
      text: 'السلام عليكم',
      phone: '+201012345678',
      now,
      db,
    });

    expect(plan).toEqual({ type: 'ignored', reason: 'bot rate limit' });
    expect(prismaMock.whatsapp_automation_settings.findFirst).not.toHaveBeenCalled();
  });

  it('returns a complaint notification plan without writing it during planning', async () => {
    const plan = await planInboundAutoReply({
      text: 'عندي شكوى من الطلب',
      phone: '+201012345678',
      pushName: 'أحمد',
      now,
      db,
    });

    expect(plan).toMatchObject({
      type: 'text',
      reason: 'intent:complaint',
      notification: {
        type: 'system',
        title: 'شكوى عميل: أحمد',
        refType: 'customer',
        refId: '+201012345678',
      },
    });
  });

  it('queues a text auto reply once with a deterministic key', async () => {
    const result = await queueInboundAutoReply({
      db,
      threadId: 8,
      customerId: 7,
      phone: '+201012345678',
      providerMessageId: 'wamid.inbound-1',
      text: 'السلام عليكم',
      now,
    });

    expect(result).toEqual({ queued: true, reason: 'intent:greeting' });
    const key = autoReplyIdempotencyKey('wamid.inbound-1');
    expect(key).toMatch(/^auto-reply:[a-f0-9]{48}$/);
    expect(key.length).toBeLessThanOrEqual(80);
    expect(key).not.toContain('wamid');
    expect(autoReplyIdempotencyKey('wamid.inbound-1')).toBe(key);
    expect(autoReplyIdempotencyKey('wamid.inbound-2')).not.toBe(key);

    expect(prismaMock.whatsapp_messages.upsert).toHaveBeenCalledTimes(1);
    expect(prismaMock.whatsapp_messages.upsert).toHaveBeenCalledWith({
      where: { idempotency_key: key },
      update: {},
      create: expect.objectContaining({
        thread_id: 8,
        customer_id: 7,
        phone: '+201012345678',
        message_type: 'text',
        sender: 'bot',
        direction: 'outbound',
        status: 'queued',
        idempotency_key: key,
        metadata: { kind: 'auto_reply', reason: 'intent:greeting' },
      }),
    });
    expect(prismaMock.whatsapp_messages.upsert.mock.calls[0]?.[0]?.create.message).toContain('BAGAZA');
  });

  it('does not plan or queue again when the inbound reply already exists', async () => {
    prismaMock.whatsapp_messages.findUnique.mockResolvedValue({ id: 40 });

    const result = await queueInboundAutoReply({
      db,
      threadId: 8,
      customerId: 7,
      phone: '+201012345678',
      providerMessageId: 'wamid.inbound-1',
      text: 'السلام عليكم',
      now,
    });

    expect(result).toEqual({ queued: false, reason: 'already_queued' });
    expect(prismaMock.whatsapp_automation_settings.findFirst).not.toHaveBeenCalled();
    expect(prismaMock.whatsapp_messages.upsert).not.toHaveBeenCalled();
  });

  it('queues keyword template replies in the outbound template format', async () => {
    prismaMock.whatsapp_automation_settings.findFirst.mockResolvedValue(settingsRow);
    prismaMock.whatsapp_keyword_triggers.findMany.mockResolvedValue([templateTrigger]);

    const result = await queueInboundAutoReply({
      db,
      threadId: 8,
      customerId: 7,
      phone: '+201012345678',
      providerMessageId: 'wamid.inbound-2',
      text: 'أوردر جديد',
      now,
    });

    expect(result).toEqual({ queued: true, reason: 'automation:keyword_template' });
    expect(prismaMock.whatsapp_messages.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        message: 'قالب WhatsApp: order_status',
        message_type: 'template',
        sender: 'bot',
        direction: 'outbound',
        status: 'queued',
        metadata: {
          kind: 'keyword_trigger',
          reason: 'automation:keyword_template',
          template: { name: 'order_status', language: 'ar_EG', components: [] },
        },
      }),
    }));
  });

  it('does not queue anything when the rate limit suppresses the reply', async () => {
    prismaMock.whatsapp_messages.count.mockResolvedValue(20);

    const result = await queueInboundAutoReply({
      db,
      threadId: 8,
      customerId: 7,
      phone: '+201012345678',
      providerMessageId: 'wamid.inbound-3',
      text: 'السلام عليكم',
      now,
    });

    expect(result).toEqual({ queued: false, reason: 'bot rate limit' });
    expect(prismaMock.whatsapp_messages.upsert).not.toHaveBeenCalled();
  });
});

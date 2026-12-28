import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { queueCustomerStatusMessage } from '../src/domains/notifications/services/customer-messages.service.js';

function makeTx(overrides: {
  settings?: Record<string, unknown> | null;
  settingsThrows?: boolean;
  mapping?: Record<string, unknown> | null;
  mappingThrows?: boolean;
  order?: Record<string, unknown> | null;
  thread?: Record<string, unknown> | null;
} = {}) {
  return {
    whatsapp_automation_settings: {
      findFirst: vi.fn(async () => {
        if (overrides.settingsThrows) throw new Error('missing table');
        return overrides.settings ?? null;
      }),
    },
    whatsapp_status_template_map: {
      findUnique: vi.fn(async () => {
        if (overrides.mappingThrows) throw new Error('missing table');
        return overrides.mapping ?? null;
      }),
    },
    orders: {
      findUnique: vi.fn(async () => overrides.order ?? {
        id: 90,
        order_number: 'BGZ-000090',
        total_price: '500.00',
        customer_id: 7,
        customers: { phone: '+201012345678' },
      }),
    },
    whatsapp_threads: {
      findFirst: vi.fn(async () => overrides.thread ?? { id: 21 }),
    },
    whatsapp_messages: {
      upsert: vi.fn(async () => ({})),
    },
  };
}

const txClient = (tx: ReturnType<typeof makeTx>) => tx as unknown as Prisma.TransactionClient;

describe('WhatsApp order-status notifications', () => {
  afterEach(() => {
    vi.clearAllMocks();
    delete process.env.WHATSAPP_APPROVED_TEMPLATES;
  });

  it('queues a free-form status message when automations tables are unavailable', async () => {
    const tx = makeTx({ settingsThrows: true, mappingThrows: true });
    await queueCustomerStatusMessage(txClient(tx), { orderId: 90, status: 'confirmed' });

    expect(tx.whatsapp_messages.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { idempotency_key: 'order-status:90:confirmed' },
      create: expect.objectContaining({
        thread_id: 21,
        customer_id: 7,
        phone: '+201012345678',
        message: expect.stringContaining('BGZ-000090'),
        sender: 'system',
        direction: 'outbound',
        status: 'queued',
        metadata: { kind: 'order_status', order_id: 90, status: 'confirmed' },
      }),
    }));
    const createData = tx.whatsapp_messages.upsert.mock.calls[0]?.[0]?.create;
    expect(createData).not.toHaveProperty('message_type');
  });

  it('skips queuing entirely when automatic order-status notifications are disabled', async () => {
    const tx = makeTx({ settings: { order_status_notifications_enabled: false } });
    await queueCustomerStatusMessage(txClient(tx), { orderId: 90, status: 'confirmed' });

    expect(tx.orders.findUnique).not.toHaveBeenCalled();
    expect(tx.whatsapp_messages.upsert).not.toHaveBeenCalled();
  });

  it('uses an Approved mapped template only when it is in the worker env allowlist', async () => {
    process.env.WHATSAPP_APPROVED_TEMPLATES = 'order_update:ar_EG';
    const tx = makeTx({
      mapping: {
        templates: { name: 'order_update', language: 'ar_EG', status: 'APPROVED' },
      },
    });
    await queueCustomerStatusMessage(txClient(tx), { orderId: 90, status: 'out_for_delivery' });

    expect(tx.whatsapp_status_template_map.findUnique).toHaveBeenCalledWith({
      where: { status_key: 'out_for_delivery' },
      include: { templates: { select: { name: true, language: true, status: true } } },
    });
    expect(tx.whatsapp_messages.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        message: 'قالب WhatsApp: order_update',
        message_type: 'template',
        metadata: {
          kind: 'order_status',
          order_id: 90,
          status: 'out_for_delivery',
          template: { name: 'order_update', language: 'ar_EG', components: [] },
        },
      }),
    }));
  });

  it('falls back to free text when the mapped template is not env-allowlisted or not approved', async () => {
    process.env.WHATSAPP_APPROVED_TEMPLATES = 'other_template:ar_EG';
    const txNotAllowed = makeTx({
      mapping: {
        templates: { name: 'order_update', language: 'ar_EG', status: 'APPROVED' },
      },
    });
    await queueCustomerStatusMessage(txClient(txNotAllowed), { orderId: 90, status: 'delivered' });
    const fallbackData = txNotAllowed.whatsapp_messages.upsert.mock.calls[0]?.[0]?.create;
    expect(fallbackData.message).toContain('BGZ-000090');
    expect(fallbackData).not.toHaveProperty('message_type');

    process.env.WHATSAPP_APPROVED_TEMPLATES = 'order_update:ar_EG';
    const txPending = makeTx({
      mapping: {
        templates: { name: 'order_update', language: 'ar_EG', status: 'PENDING' },
      },
    });
    await queueCustomerStatusMessage(txClient(txPending), { orderId: 90, status: 'delivered' });
    const pendingFallback = txPending.whatsapp_messages.upsert.mock.calls[0]?.[0]?.create;
    expect(pendingFallback).not.toHaveProperty('message_type');
  });

  it('never throws to the caller when queuing fails or the customer has no phone', async () => {
    const noPhone = makeTx({
      order: {
        id: 90,
        order_number: 'BGZ-000090',
        total_price: '500.00',
        customer_id: 7,
        customers: { phone: null },
      },
    });
    await expect(queueCustomerStatusMessage(txClient(noPhone), {
      orderId: 90,
      status: 'confirmed',
    })).resolves.toBeUndefined();
    expect(noPhone.whatsapp_messages.upsert).not.toHaveBeenCalled();

    const failing = makeTx();
    failing.whatsapp_messages.upsert.mockRejectedValue(new Error('insert failed'));
    await expect(queueCustomerStatusMessage(txClient(failing), {
      orderId: 90,
      status: 'confirmed',
    })).resolves.toBeUndefined();
  });
});

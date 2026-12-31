import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { prismaMock, transactionOptions } = vi.hoisted(() => ({
  prismaMock: {
    $transaction: vi.fn(),
    customers: { findMany: vi.fn() },
    whatsapp_events: {
      createMany: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    whatsapp_threads: { create: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
    whatsapp_messages: {
      count: vi.fn(),
      create: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      upsert: vi.fn(),
    },
    whatsapp_automation_settings: { findFirst: vi.fn() },
    whatsapp_keyword_triggers: { findMany: vi.fn() },
  },
  transactionOptions: { maxWait: 10_000, timeout: 20_000 },
}));

vi.mock('../src/core/database/index.js', () => ({
  prisma: prismaMock,
  TRANSACTION_OPTIONS: transactionOptions,
}));

import {
  persistMetaInboxEvents,
  processWhatsappInboxBatch,
  toMetaInboxRecord,
} from '../src/domains/whatsapp/services/inbox.service.js';
import type { NormalizedMetaWebhookEvent } from '../src/domains/whatsapp/providers/meta-cloud-api.js';

const incomingEvent: NormalizedMetaWebhookEvent = {
  kind: 'message',
  eventKey: 'message:wamid.test-1',
  phone: '+201012345678',
  providerMessageId: 'wamid.test-1',
  timestamp: 1760000000,
  text: 'السلام عليكم',
  messageType: 'text',
};

describe('WhatsApp durable inbox', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.whatsapp_messages.count.mockResolvedValue(0);
    prismaMock.whatsapp_messages.upsert.mockResolvedValue({ id: 40 });
    prismaMock.whatsapp_automation_settings.findFirst.mockResolvedValue(null);
    prismaMock.whatsapp_keyword_triggers.findMany.mockResolvedValue([]);
  });

  afterEach(() => vi.clearAllMocks());

  it('persists normalized events with a hashed deduplication key', async () => {
    prismaMock.whatsapp_events.createMany.mockResolvedValue({ count: 1 });
    const record = toMetaInboxRecord(incomingEvent);

    expect(record.event_key).toBe(createHash('sha256').update('meta:message:wamid.test-1').digest('hex'));
    expect(record.event_key).not.toContain('201012345678');
    expect(await persistMetaInboxEvents([incomingEvent])).toBe(1);
    expect(prismaMock.whatsapp_events.createMany).toHaveBeenCalledWith({
      data: [record],
      skipDuplicates: true,
    });
  });

  it('lets the database unique event key suppress duplicate webhook deliveries', async () => {
    prismaMock.whatsapp_events.createMany.mockResolvedValue({ count: 0 });

    await expect(persistMetaInboxEvents([incomingEvent])).resolves.toBe(0);

    expect(prismaMock.whatsapp_events.createMany).toHaveBeenCalledWith(expect.objectContaining({
      skipDuplicates: true,
    }));
  });

  it('matches one exact customer and persists an incoming message once', async () => {
    const eventRow = { id: 11n, status: 'pending', attempts: 0, ...toMetaInboxRecord(incomingEvent) };
    const processingEvent = { ...eventRow, status: 'processing', lock_token: null };
    prismaMock.$transaction.mockImplementation(async (operation) => operation(prismaMock));
    prismaMock.whatsapp_events.findMany.mockResolvedValue([{ id: eventRow.id, attempts: 0 }]);
    prismaMock.whatsapp_events.findUnique.mockImplementation(async () => processingEvent);
    prismaMock.whatsapp_events.updateMany.mockImplementation(async ({ data }) => {
      if (data.status === 'processing') processingEvent.lock_token = data.lock_token;
      return { count: 1 };
    });
    prismaMock.customers.findMany.mockResolvedValue([{ id: 7, phone: '+201012345678' }]);
    prismaMock.whatsapp_threads.findFirst.mockResolvedValue(null);
    prismaMock.whatsapp_threads.create.mockResolvedValue({ id: 21, customer_id: 7 });
    prismaMock.whatsapp_messages.findUnique.mockResolvedValue(null);

    const result = await processWhatsappInboxBatch({ now: new Date('2026-01-01T00:00:00.000Z') });

    expect(result).toMatchObject([{ id: 11n, status: 'processed' }]);
    expect(prismaMock.whatsapp_threads.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ phone: '+201012345678', customer_id: 7 }),
    }));
    expect(prismaMock.whatsapp_messages.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        thread_id: 21,
        customer_id: 7,
        provider_message_id: 'wamid.test-1',
        direction: 'inbound',
        status: 'received',
      }),
    }));
    expect(prismaMock.whatsapp_threads.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ unread_count: { increment: 1 } }),
    }));
    expect(prismaMock.whatsapp_messages.upsert).toHaveBeenCalledWith({
      where: { idempotency_key: expect.stringMatching(/^auto-reply:[a-f0-9]{48}$/) },
      update: {},
      create: expect.objectContaining({
        thread_id: 21,
        customer_id: 7,
        phone: '+201012345678',
        message_type: 'text',
        sender: 'bot',
        direction: 'outbound',
        status: 'queued',
        metadata: { kind: 'auto_reply', reason: 'intent:greeting' },
      }),
    });
    expect(prismaMock.whatsapp_messages.upsert.mock.calls[0]?.[0]?.create.message).toContain('BAGAZA');
    expect(prismaMock.$transaction).toHaveBeenCalledWith(expect.any(Function), transactionOptions);
  });

  it('does not move thread timestamps backward when an older inbound message arrives', async () => {
    const newerMessageAt = new Date('2025-12-01T00:00:00.000Z');
    const newerInboundAt = new Date('2025-11-01T00:00:00.000Z');
    const eventRow = { id: 15n, status: 'pending', attempts: 0, ...toMetaInboxRecord(incomingEvent) };
    const processingEvent = { ...eventRow, status: 'processing', lock_token: null };
    prismaMock.$transaction.mockImplementation(async (operation) => operation(prismaMock));
    prismaMock.whatsapp_events.findMany.mockResolvedValue([{ id: eventRow.id, attempts: 0 }]);
    prismaMock.whatsapp_events.findUnique.mockImplementation(async () => processingEvent);
    prismaMock.whatsapp_events.updateMany.mockImplementation(async ({ data }) => {
      if (data.status === 'processing') processingEvent.lock_token = data.lock_token;
      return { count: 1 };
    });
    prismaMock.customers.findMany.mockResolvedValue([]);
    prismaMock.whatsapp_threads.findFirst.mockResolvedValue({
      id: 24,
      customer_id: 7,
      last_message_at: newerMessageAt,
      last_inbound_at: newerInboundAt,
    });
    prismaMock.whatsapp_messages.findUnique.mockResolvedValue(null);

    await processWhatsappInboxBatch({ now: new Date('2026-01-01T00:00:00.000Z') });

    expect(prismaMock.whatsapp_threads.create).not.toHaveBeenCalled();
    expect(prismaMock.whatsapp_threads.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 24 },
      data: expect.objectContaining({
        last_message_at: newerMessageAt,
        last_inbound_at: newerInboundAt,
        unread_count: { increment: 1 },
      }),
    }));
    expect(prismaMock.$transaction).toHaveBeenCalledWith(expect.any(Function), transactionOptions);
  });

  it('leaves ambiguous customer matches unassociated instead of merging them', async () => {
    const eventRow = { id: 12n, status: 'pending', attempts: 0, ...toMetaInboxRecord(incomingEvent) };
    const processingEvent = { ...eventRow, status: 'processing', lock_token: null };
    prismaMock.$transaction.mockImplementation(async (operation) => operation(prismaMock));
    prismaMock.whatsapp_events.findMany.mockResolvedValue([{ id: eventRow.id, attempts: 0 }]);
    prismaMock.whatsapp_events.findUnique.mockImplementation(async () => processingEvent);
    prismaMock.whatsapp_events.updateMany.mockImplementation(async ({ data }) => {
      if (data.status === 'processing') processingEvent.lock_token = data.lock_token;
      return { count: 1 };
    });
    prismaMock.customers.findMany.mockResolvedValue([
      { id: 7, phone: '+201012345678' },
      { id: 8, phone: '+201012345678' },
    ]);
    prismaMock.whatsapp_threads.findFirst.mockResolvedValue(null);
    prismaMock.whatsapp_threads.create.mockResolvedValue({ id: 22, customer_id: null });
    prismaMock.whatsapp_messages.findUnique.mockResolvedValue(null);

    await processWhatsappInboxBatch({ now: new Date('2026-01-01T00:00:00.000Z') });

    expect(prismaMock.whatsapp_threads.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ customer_id: null }),
    }));
    expect(prismaMock.whatsapp_messages.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ customer_id: null }),
    }));
  });

  it('reclaims expired processing leases after a worker restart', async () => {
    const eventRow = { id: 13n, status: 'processing', attempts: 1, ...toMetaInboxRecord(incomingEvent) };
    const processingEvent = { ...eventRow, lock_token: null };
    prismaMock.$transaction.mockImplementation(async (operation) => operation(prismaMock));
    prismaMock.whatsapp_events.findMany.mockResolvedValue([{ id: eventRow.id, attempts: 1 }]);
    prismaMock.whatsapp_events.findUnique.mockImplementation(async () => processingEvent);
    prismaMock.whatsapp_events.updateMany.mockImplementation(async ({ data }) => {
      if (data.status === 'processing') processingEvent.lock_token = data.lock_token;
      return { count: 1 };
    });
    prismaMock.customers.findMany.mockResolvedValue([]);
    prismaMock.whatsapp_threads.findFirst.mockResolvedValue(null);
    prismaMock.whatsapp_threads.create.mockResolvedValue({ id: 23, customer_id: null });
    prismaMock.whatsapp_messages.findUnique.mockResolvedValue({ id: 30 });

    const now = new Date('2026-01-01T00:00:00.000Z');
    await processWhatsappInboxBatch({ now });

    expect(prismaMock.whatsapp_events.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        OR: expect.arrayContaining([expect.objectContaining({ status: 'processing' })]),
      }),
    }));
    expect(prismaMock.whatsapp_messages.create).not.toHaveBeenCalled();
    expect(prismaMock.whatsapp_messages.upsert).not.toHaveBeenCalled();
  });

  it('applies a delivery receipt to the matching outbound provider message', async () => {
    const statusEvent: NormalizedMetaWebhookEvent = {
      kind: 'status',
      eventKey: 'status:wamid.outgoing-1:delivered:1760000100:201012345678',
      providerMessageId: 'wamid.outgoing-1',
      recipient: '+201012345678',
      timestamp: 1760000100,
      status: 'delivered',
      errorCodes: [],
    };
    const eventRow = { id: 14n, status: 'pending', attempts: 0, ...toMetaInboxRecord(statusEvent) };
    const processingEvent = { ...eventRow, status: 'processing', lock_token: null };
    prismaMock.$transaction.mockImplementation(async (operation) => operation(prismaMock));
    prismaMock.whatsapp_events.findMany.mockResolvedValue([{ id: eventRow.id, attempts: 0 }]);
    prismaMock.whatsapp_events.findUnique.mockImplementation(async () => processingEvent);
    prismaMock.whatsapp_events.updateMany.mockImplementation(async ({ data }) => {
      if (data.status === 'processing') processingEvent.lock_token = data.lock_token;
      return { count: 1 };
    });
    prismaMock.whatsapp_messages.findUnique.mockResolvedValue({
      id: 31,
      status: 'accepted',
      last_status_at: null,
      thread_id: 21,
      customer_id: 7,
    });

    await processWhatsappInboxBatch({ now: new Date('2026-01-01T00:00:00.000Z') });

    expect(prismaMock.whatsapp_messages.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 31 },
      data: expect.objectContaining({
        status: 'delivered',
        delivered_at: new Date(1760000100 * 1000),
      }),
    }));
    expect(prismaMock.whatsapp_messages.upsert).not.toHaveBeenCalled();
  });
});

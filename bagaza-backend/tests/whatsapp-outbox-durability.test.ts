import { afterEach, describe, expect, it, vi } from 'vitest';

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    $transaction: vi.fn(),
    whatsapp_messages: { findMany: vi.fn() },
    whatsapp_delivery_attempts: { updateMany: vi.fn() },
  },
}));

vi.mock('../src/core/database/index.js', () => ({ prisma: prismaMock }));

import {
  processWhatsappOutboxBatch,
} from '../src/domains/whatsapp/services/outbox.service.js';
import { WhatsAppProviderError, type WhatsAppProvider } from '../src/domains/whatsapp/providers/meta-cloud-api.js';

function setTransactionMocks(
  message: Record<string, unknown>,
  maxAttemptNo: number | null = null,
) {
  const tx = {
    whatsapp_messages: {
      updateMany: vi.fn().mockImplementation(async ({ data }) => {
        if (data.status === 'sending') message.lock_token = data.lock_token;
        return { count: 1 };
      }),
      findUnique: vi.fn().mockResolvedValue(message),
    },
    whatsapp_delivery_attempts: {
      aggregate: vi.fn().mockResolvedValue({ _max: { attempt_no: maxAttemptNo } }),
      create: vi.fn().mockResolvedValue({}),
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    whatsapp_threads: { update: vi.fn().mockResolvedValue({}) },
  };
  prismaMock.$transaction.mockImplementation(async (operation) => operation(tx));
  return tx;
}

function candidate(attempts = 0) {
  return {
    id: 41,
    attempts,
    status: 'queued',
    idempotency_key: 'outbox-message-key-41',
    phone: '+201012345678',
    message: 'متاح؟',
    message_type: 'text',
    metadata: null,
    thread_id: 8,
    lock_token: null,
    threads: { last_inbound_at: new Date('2026-01-01T11:00:00.000Z') },
  };
}

function setQueuedCandidate(message: ReturnType<typeof candidate>) {
  prismaMock.whatsapp_messages.findMany
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([message]);
}

describe('durable WhatsApp outbox', () => {
  afterEach(() => vi.clearAllMocks());

  it('records provider acceptance without claiming the message was sent or delivered', async () => {
    const now = new Date('2026-01-01T12:00:00.000Z');
    const queued = candidate();
    const sending = { ...queued, attempts: 1, status: 'sending', lock_token: null };
    setQueuedCandidate(queued);
    const tx = setTransactionMocks(sending);
    const provider: WhatsAppProvider = {
      sendText: vi.fn().mockResolvedValue({ providerMessageId: 'wamid.accepted-1' }),
      sendTemplate: vi.fn(),
    };

    await expect(processWhatsappOutboxBatch(provider, { now })).resolves.toEqual([
      { id: 41, status: 'accepted' },
    ]);

    expect(provider.sendText).toHaveBeenCalledWith('+201012345678', 'متاح؟');
    expect(tx.whatsapp_messages.updateMany.mock.calls[1]?.[0].data).toMatchObject({
      status: 'accepted',
      provider_message_id: 'wamid.accepted-1',
      accepted_at: now,
    });
    expect(tx.whatsapp_messages.updateMany.mock.calls[1]?.[0].data).not.toHaveProperty('sent_at');
    expect(tx.whatsapp_threads.update).toHaveBeenCalledWith({
      where: { id: 8 },
      data: { last_message_at: now, last_outbound_at: now },
    });
    expect(tx.whatsapp_delivery_attempts.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ outcome: 'accepted', provider_message_id: 'wamid.accepted-1' }),
    }));
  });

  it('allocates the next delivery attempt number when an earlier attempt already exists', async () => {
    const now = new Date('2026-01-01T12:00:00.000Z');
    const queued = candidate(0);
    setQueuedCandidate(queued);
    const tx = setTransactionMocks(
      { ...queued, attempts: 1, status: 'sending', lock_token: null },
      1,
    );
    const provider: WhatsAppProvider = {
      sendText: vi.fn().mockRejectedValue(new WhatsAppProviderError(
        'authorization error',
        'rejected',
        '100',
        false,
        400,
      )),
      sendTemplate: vi.fn(),
    };

    await expect(processWhatsappOutboxBatch(provider, { now })).resolves.toEqual([
      { id: 41, status: 'failed' },
    ]);

    expect(tx.whatsapp_delivery_attempts.aggregate).toHaveBeenCalledWith({
      where: { message_id: 41 },
      _max: { attempt_no: true },
    });
    expect(tx.whatsapp_delivery_attempts.create).toHaveBeenCalledWith({
      data: {
        message_id: 41,
        attempt_no: 2,
        outcome: 'sending',
        started_at: now,
      },
    });
    expect(tx.whatsapp_delivery_attempts.update).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        message_id_attempt_no: {
          message_id: 41,
          attempt_no: 2,
        },
      },
      data: expect.objectContaining({
        outcome: 'rejected',
        error_code: '100',
        http_status: 400,
      }),
    }));
  });

  it('marks ambiguous provider outcomes unknown and does not schedule an automatic resend', async () => {
    const queued = candidate();
    setQueuedCandidate(queued);
    const tx = setTransactionMocks({ ...queued, attempts: 1, status: 'sending', lock_token: null });
    const provider: WhatsAppProvider = {
      sendText: vi.fn().mockRejectedValue(new WhatsAppProviderError(
        'outcome unknown',
        'unknown',
        'network_outcome_unknown',
      )),
      sendTemplate: vi.fn(),
    };

    await expect(processWhatsappOutboxBatch(provider, { now: new Date('2026-01-01T12:00:00.000Z') }))
      .resolves.toEqual([{ id: 41, status: 'unknown' }]);

    expect(tx.whatsapp_messages.updateMany.mock.calls[1]?.[0].data).toMatchObject({
      status: 'unknown',
      error_code: 'network_outcome_unknown',
      next_attempt_at: null,
    });
  });

  it('keeps rate-limit failures explicitly retryable after bounded automatic attempts', async () => {
    const queued = candidate(2);
    setQueuedCandidate(queued);
    const tx = setTransactionMocks({ ...queued, attempts: 3, status: 'sending', lock_token: null });
    const provider: WhatsAppProvider = {
      sendText: vi.fn().mockRejectedValue(new WhatsAppProviderError(
        'rate limited',
        'rejected',
        'meta-rate-limit',
        true,
        429,
      )),
      sendTemplate: vi.fn(),
    };

    await expect(processWhatsappOutboxBatch(provider, { now: new Date('2026-01-01T12:00:00.000Z') }))
      .resolves.toEqual([{ id: 41, status: 'failed' }]);

    expect(tx.whatsapp_messages.updateMany.mock.calls[1]?.[0].data).toMatchObject({
      status: 'failed',
      error_code: '429',
    });
    expect(tx.whatsapp_delivery_attempts.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ error_code: 'meta-rate-limit', http_status: 429 }),
    }));
  });

  it('marks expired sending leases unknown during restart recovery instead of resending', async () => {
    const expired = { id: 51, attempts: 1, lock_token: 'lost-lease' };
    prismaMock.whatsapp_messages.findMany
      .mockResolvedValueOnce([expired])
      .mockResolvedValueOnce([]);
    const tx = setTransactionMocks({});

    await expect(processWhatsappOutboxBatch({
      sendText: vi.fn(),
      sendTemplate: vi.fn(),
    }, { now: new Date('2026-01-01T12:02:00.000Z') })).resolves.toEqual([]);

    expect(tx.whatsapp_messages.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 51, status: 'sending', lock_token: 'lost-lease' }),
      data: expect.objectContaining({ status: 'unknown', error_code: 'outcome_unknown' }),
    }));
  });

  it('fails image and unknown message types instead of sending placeholder text', async () => {
    const now = new Date('2026-01-01T12:00:00.000Z');
    for (const [messageType, expectedCode] of [
      ['image', 'attachment_not_supported'],
      ['video', 'unsupported_message_type'],
    ] as const) {
      vi.clearAllMocks();
      const queued = { ...candidate(), message_type: messageType };
      setQueuedCandidate(queued);
      const tx = setTransactionMocks({ ...queued, attempts: 1, status: 'sending', lock_token: null });
      const provider: WhatsAppProvider = {
        sendText: vi.fn(),
        sendTemplate: vi.fn(),
      };

      await expect(processWhatsappOutboxBatch(provider, { now })).resolves.toEqual([
        { id: 41, status: 'failed' },
      ]);
      expect(provider.sendText).not.toHaveBeenCalled();
      expect(provider.sendTemplate).not.toHaveBeenCalled();
      expect(tx.whatsapp_messages.updateMany.mock.calls[1]?.[0].data).toMatchObject({
        status: 'failed',
        error_code: expectedCode,
      });
    }
  });
});

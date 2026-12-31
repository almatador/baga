import { createHash, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prisma, TRANSACTION_OPTIONS } from '../../../core/database/index.js';
import {
  notifyQuietly,
  type NotificationInput,
} from '../../notifications/services/notifications.service.js';
import { normalizeMetaPhone, type NormalizedMetaWebhookEvent } from '../providers/meta-cloud-api.js';
import { queueInboundAutoReply } from './auto-reply.service.js';

const INBOX_LEASE_MS = 60_000;
const MAX_INBOX_ATTEMPTS = 8;

export function toMetaInboxRecord(event: NormalizedMetaWebhookEvent) {
  const eventKey = createHash('sha256').update(`meta:${event.eventKey}`).digest('hex');
  const direction = event.kind === 'message' ? 'in' : 'out';
  const phone = event.kind === 'message' ? event.phone : event.recipient;

  return {
    wa_message_id: `meta:${eventKey}`,
    event_key: eventKey,
    event_type: event.kind,
    direction,
    chat_jid: phone,
    sender_jid: phone,
    payload: event as unknown as Prisma.InputJsonValue,
    status: 'pending',
  };
}

export async function persistMetaInboxEvents(events: NormalizedMetaWebhookEvent[]): Promise<number> {
  if (!events.length) return 0;
  const result = await prisma.whatsapp_events.createMany({
    data: events.map(toMetaInboxRecord),
    skipDuplicates: true,
  });
  return result.count;
}

export async function processWhatsappInboxBatch(options: { max?: number; now?: Date } = {}) {
  const now = options.now ?? new Date();
  const max = Math.min(Math.max(options.max ?? 20, 1), 100);
  const candidates = await prisma.whatsapp_events.findMany({
    where: eligibleInboxEvents(now),
    orderBy: { id: 'asc' },
    take: max,
    select: { id: true, attempts: true },
  });
  const results: Array<{ id: bigint; status: 'processed' | 'retry' | 'dead' | 'claimed' }> = [];

  for (const candidate of candidates) {
    const lockToken = randomUUID();
    const claimed = await prisma.whatsapp_events.updateMany({
      where: {
        id: candidate.id,
        attempts: candidate.attempts,
        AND: [eligibleInboxEvents(now)],
      },
      data: {
        status: 'processing',
        attempts: { increment: 1 },
        locked_at: now,
        lock_token: lockToken,
      },
    });
    if (claimed.count !== 1) continue;

    try {
      const notifications = await processClaimedInboxEvent(candidate.id, lockToken, now);
      for (const notification of notifications) {
        await notifyQuietly(notification);
      }
      results.push({ id: candidate.id, status: 'processed' });
    } catch (error) {
      const code = error instanceof RetryInboxEvent ? error.code : 'inbox_processing_failed';
      const attempt = candidate.attempts + 1;
      const terminal = attempt >= MAX_INBOX_ATTEMPTS;
      const retryAt = new Date(now.getTime() + retryDelayMs(attempt));
      await prisma.whatsapp_events.updateMany({
        where: { id: candidate.id, status: 'processing', lock_token: lockToken },
        data: {
          status: terminal ? 'dead' : 'retry',
          next_attempt_at: terminal ? null : retryAt,
          locked_at: null,
          lock_token: null,
          processed_at: terminal ? now : null,
          error: code,
        },
      });
      results.push({ id: candidate.id, status: terminal ? 'dead' : 'retry' });
    }
  }

  return results;
}

function eligibleInboxEvents(now: Date) {
  return {
    OR: [
      { status: 'pending', OR: [{ next_attempt_at: null }, { next_attempt_at: { lte: now } }] },
      { status: 'retry', next_attempt_at: { lte: now } },
      { status: 'processing', locked_at: { lt: new Date(now.getTime() - INBOX_LEASE_MS) } },
    ],
  };
}

function retryDelayMs(attempt: number) {
  return Math.min(5_000 * 2 ** Math.max(attempt - 1, 0), 15 * 60_000);
}

class RetryInboxEvent extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

async function processClaimedInboxEvent(
  eventId: bigint,
  lockToken: string,
  now: Date,
): Promise<NotificationInput[]> {
  let queuedNotification: NotificationInput | undefined;

  await prisma.$transaction(async (tx) => {
    const event = await tx.whatsapp_events.findUnique({ where: { id: eventId } });
    if (!event || event.status !== 'processing' || event.lock_token !== lockToken) {
      throw new RetryInboxEvent('inbox_lease_lost');
    }

    if (event.event_type === 'message') {
      const incoming = await persistIncomingMessage(tx, event);
      if (incoming.inserted && incoming.messageType === 'text' && incoming.text.trim()) {
        const reply = await queueInboundAutoReply({
          db: tx,
          threadId: incoming.threadId,
          customerId: incoming.customerId,
          phone: incoming.phone,
          providerMessageId: incoming.providerMessageId,
          text: incoming.text,
          now,
        });
        if (reply.notification) queuedNotification = reply.notification;
      }
    } else if (event.event_type === 'status') {
      await persistDeliveryStatus(tx, event, now);
    }

    const completed = await tx.whatsapp_events.updateMany({
      where: { id: eventId, status: 'processing', lock_token: lockToken },
      data: {
        status: 'processed',
        processed_at: now,
        next_attempt_at: null,
        locked_at: null,
        lock_token: null,
        error: null,
      },
    });
    if (completed.count !== 1) throw new RetryInboxEvent('inbox_lease_lost');
  }, TRANSACTION_OPTIONS);

  return queuedNotification ? [queuedNotification] : [];
}

type PersistedIncomingMessage = {
  inserted: boolean;
  threadId: number;
  customerId: number | null;
  phone: string;
  providerMessageId: string;
  text: string;
  messageType: 'text' | 'image' | 'media_group' | 'system';
};

async function persistIncomingMessage(
  tx: Prisma.TransactionClient,
  event: {
    id: bigint;
    payload: Prisma.JsonValue | null;
  },
): Promise<PersistedIncomingMessage> {
  const payload = readPayload(event.payload);
  if (
    payload.kind !== 'message'
    || typeof payload.phone !== 'string'
    || typeof payload.providerMessageId !== 'string'
    || typeof payload.timestamp !== 'number'
    || typeof payload.text !== 'string'
    || typeof payload.messageType !== 'string'
  ) {
    throw new RetryInboxEvent('invalid_inbox_message');
  }

  const phone = normalizeMetaPhone(payload.phone);
  const messageDate = new Date(payload.timestamp * 1000);
  if (!Number.isFinite(messageDate.getTime())) throw new RetryInboxEvent('invalid_inbox_timestamp');

  const matchingCustomers = await tx.customers.findMany({
    where: { phone: { in: [phone, phone.slice(1)] } },
    select: { id: true, phone: true },
    take: 3,
  });
  const exactMatches = matchingCustomers.filter((customer) => {
    try {
      return normalizeMetaPhone(customer.phone) === phone;
    } catch {
      return false;
    }
  });
  const matchedCustomerId = exactMatches.length === 1 ? exactMatches[0]!.id : null;

  let thread = await tx.whatsapp_threads.findFirst({
    where: {
      OR: [
        { phone },
        { chat_jid: phone },
        { chat_jid: `${phone.slice(1)}@s.whatsapp.net` },
      ],
    },
  });
  if (!thread) {
    try {
      thread = await tx.whatsapp_threads.create({
        data: {
          chat_jid: phone,
          phone,
          customer_id: matchedCustomerId,
          last_message_at: messageDate,
          last_inbound_at: messageDate,
          unread_count: 0,
        },
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      thread = await tx.whatsapp_threads.findFirst({
        where: { OR: [{ phone }, { chat_jid: phone }] },
      });
      if (!thread) throw error;
    }
  }

  const customerId = thread.customer_id ?? matchedCustomerId;
  if (!thread.customer_id && customerId) {
    thread = await tx.whatsapp_threads.update({
      where: { id: thread.id },
      data: { customer_id: customerId },
    });
  }

  const existingMessage = await tx.whatsapp_messages.findUnique({
    where: { provider_message_id: payload.providerMessageId },
  });
  if (!existingMessage) {
    await tx.whatsapp_messages.create({
      data: {
        thread_id: thread.id,
        customer_id: thread.customer_id ?? customerId,
        phone,
        message: payload.text,
        message_type: normalizeMessageType(payload.messageType),
        sender: 'user',
        direction: 'inbound',
        status: 'received',
        provider_message_id: payload.providerMessageId,
        created_at: messageDate,
      },
    });
    await tx.whatsapp_threads.update({
      where: { id: thread.id },
      data: {
        last_message_at: thread.last_message_at && thread.last_message_at.getTime() >= messageDate.getTime()
          ? thread.last_message_at
          : messageDate,
        last_inbound_at: thread.last_inbound_at && thread.last_inbound_at.getTime() >= messageDate.getTime()
          ? thread.last_inbound_at
          : messageDate,
        unread_count: { increment: 1 },
      },
    });
  }
  await tx.whatsapp_events.update({
    where: { id: event.id },
    data: { thread_id: thread.id, customer_id: thread.customer_id ?? customerId },
  });

  return {
    inserted: !existingMessage,
    threadId: thread.id,
    customerId: thread.customer_id ?? customerId,
    phone,
    providerMessageId: payload.providerMessageId,
    text: payload.text,
    messageType: normalizeMessageType(payload.messageType),
  };
}

async function persistDeliveryStatus(
  tx: Prisma.TransactionClient,
  event: { id: bigint; payload: Prisma.JsonValue | null },
  now: Date,
) {
  const payload = readPayload(event.payload);
  if (
    payload.kind !== 'status'
    || typeof payload.providerMessageId !== 'string'
    || typeof payload.timestamp !== 'number'
    || !isProviderStatus(payload.status)
  ) {
    throw new RetryInboxEvent('invalid_inbox_status');
  }

  const message = await tx.whatsapp_messages.findUnique({
    where: { provider_message_id: payload.providerMessageId },
  });
  if (!message) throw new RetryInboxEvent('provider_message_not_found');

  const occurredAt = new Date(payload.timestamp * 1000);
  if (!Number.isFinite(occurredAt.getTime())) throw new RetryInboxEvent('invalid_inbox_timestamp');
  if (message.last_status_at && message.last_status_at > occurredAt) {
    await tx.whatsapp_events.update({ where: { id: event.id }, data: { thread_id: message.thread_id, customer_id: message.customer_id } });
    return;
  }

  const currentRank = deliveryRank(message.status);
  const nextRank = deliveryRank(payload.status);
  const terminalDelivery = message.status === 'delivered' || message.status === 'read';
  const shouldUpdate = !terminalDelivery && (payload.status === 'failed' || nextRank >= currentRank);
  if (shouldUpdate) {
    await tx.whatsapp_messages.update({
      where: { id: message.id },
      data: {
        status: payload.status,
        last_status_at: occurredAt,
        ...(payload.status === 'sent' ? { sent_at: occurredAt } : {}),
        ...(payload.status === 'delivered' ? { delivered_at: occurredAt } : {}),
        ...(payload.status === 'read' ? { read_at: occurredAt } : {}),
        ...(payload.status === 'failed'
          ? {
              failed_at: occurredAt,
              error_code: Array.isArray(payload.errorCodes) ? payload.errorCodes[0]?.slice(0, 40) ?? 'provider_failed' : 'provider_failed',
            }
          : {}),
        updated_at: now,
      },
    });
  }
  await tx.whatsapp_events.update({
    where: { id: event.id },
    data: { thread_id: message.thread_id, customer_id: message.customer_id },
  });
}

function readPayload(value: Prisma.JsonValue | null): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new RetryInboxEvent('invalid_inbox_payload');
  }
  return value as Record<string, unknown>;
}

function normalizeMessageType(value: string): 'text' | 'image' | 'media_group' | 'system' {
  if (value === 'image' || value === 'media_group') return value;
  if (value === 'text') return 'text';
  return 'system';
}

function isProviderStatus(value: unknown): value is 'sent' | 'delivered' | 'read' | 'failed' {
  return value === 'sent' || value === 'delivered' || value === 'read' || value === 'failed';
}

function deliveryRank(value: string | null) {
  return value === 'read' ? 4 : value === 'delivered' ? 3 : value === 'sent' ? 2 : value === 'accepted' ? 1 : 0;
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
}

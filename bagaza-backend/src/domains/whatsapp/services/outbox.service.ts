import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../../core/database/index.js';
import { normalizeMetaPhone, WhatsAppProviderError, type WhatsAppProvider } from '../providers/meta-cloud-api.js';

const OUTBOX_LEASE_MS = 60_000;
const MAX_DELIVERY_ATTEMPTS = 3;
const SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

export type QueuedMessage = {
  id: number;
  phone: string;
  message: string;
  metadata: Prisma.JsonValue | null;
};

export type OutboxResult = {
  id: number;
  status: 'accepted' | 'failed' | 'unknown' | 'retry' | 'skipped';
};

type ClaimedOutboxMessage = Prisma.whatsapp_messagesGetPayload<{
  include: { threads: { select: { last_inbound_at: true } } };
}> & {
  delivery_attempt_no: number;
};

export type ApprovedTemplate = { name: string; language: string };

export function jidFromPhone(phone: string): string | null {
  try {
    return `${normalizeMetaPhone(phone).slice(1)}@s.whatsapp.net`;
  } catch {
    return null;
  }
}

export function approvedTemplatesFromEnv(value = process.env.WHATSAPP_APPROVED_TEMPLATES ?? ''): ApprovedTemplate[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .flatMap((item) => {
      const [name, language, ...extra] = item.split(':');
      if (
        extra.length
        || !name
        || !language
        || !/^[a-z0-9_]{1,512}$/.test(name)
        || !/^[a-z]{2,3}_[A-Z]{2,4}$/.test(language)
      ) return [];
      return [{ name, language }];
    });
}

export function isWithinWhatsAppServiceWindow(lastInboundAt: Date | null, now = new Date()): boolean {
  return Boolean(lastInboundAt && lastInboundAt.getTime() > now.getTime() - SERVICE_WINDOW_MS);
}

export async function queueWhatsappMessage(input: {
  phone: string | null;
  message: string;
  metadata?: Record<string, unknown> | null;
  idempotencyKey?: string;
}): Promise<QueuedMessage | null> {
  if (!input.phone) return null;
  const phone = normalizeMetaPhone(input.phone);
  return prisma.whatsapp_messages.create({
    data: {
      phone,
      message: input.message,
      sender: 'bot',
      direction: 'outbound',
      status: 'queued',
      idempotency_key: input.idempotencyKey ?? randomUUID(),
      metadata: (input.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
    },
  }) as Promise<QueuedMessage>;
}

export async function processWhatsappOutboxBatch(
  provider: WhatsAppProvider,
  options: { max?: number; now?: Date } = {},
): Promise<OutboxResult[]> {
  const now = options.now ?? new Date();
  const max = Math.min(Math.max(options.max ?? 20, 1), 100);
  await markExpiredSendsUnknown(now);
  const candidates = await prisma.whatsapp_messages.findMany({
    where: {
      status: { in: ['queued', 'pending'] },
      idempotency_key: { not: null },
      phone: { not: null },
      OR: [{ next_attempt_at: null }, { next_attempt_at: { lte: now } }],
    },
    orderBy: { created_at: 'asc' },
    take: max,
  });
  const results: OutboxResult[] = [];

  for (const candidate of candidates) {
    const claimed = await claimOutboxMessage(candidate, now);
    if (!claimed) continue;

    if (!claimed.phone) {
      await finishAttempt(claimed, {
        outcome: 'rejected',
        status: 'failed',
        errorCode: 'invalid_recipient',
        now,
      });
      results.push({ id: claimed.id, status: 'failed' });
      continue;
    }

    // Media sending is intentionally not implemented yet. Never send an
    // attachment metadata row (or unknown type) as a text message.
    if (
      claimed.message_type !== null
      && claimed.message_type !== 'text'
      && claimed.message_type !== 'template'
    ) {
      await finishAttempt(claimed, {
        outcome: 'rejected',
        status: 'failed',
        errorCode: claimed.message_type === 'image' ? 'attachment_not_supported' : 'unsupported_message_type',
        now,
      });
      results.push({ id: claimed.id, status: 'failed' });
      continue;
    }

    if (
      claimed.message_type !== 'template'
      && !isWithinWhatsAppServiceWindow(claimed.threads?.last_inbound_at ?? null, now)
    ) {
      await finishAttempt(claimed, {
        outcome: 'rejected',
        status: 'failed',
        errorCode: 'outside_service_window',
        now,
      });
      results.push({ id: claimed.id, status: 'failed' });
      continue;
    }

    const startedAt = now;
    try {
      const phone = normalizeMetaPhone(claimed.phone);
      const template = claimed.message_type === 'template' ? readTemplate(claimed.metadata) : null;
      const result = template
        ? await provider.sendTemplate({ to: phone, ...template })
        : await provider.sendText(phone, claimed.message);
      await finishAttempt(claimed, {
        outcome: 'accepted',
        status: 'accepted',
        providerMessageId: result.providerMessageId,
        now,
        startedAt,
      });
      results.push({ id: claimed.id, status: 'accepted' });
    } catch (error) {
      const classified = classifyProviderError(error);
      const retry = classified.outcome === 'rejected'
        && classified.retryable
        && claimed.attempts < MAX_DELIVERY_ATTEMPTS;
      const status = classified.outcome === 'unknown'
        ? 'unknown'
        : retry ? 'queued' : 'failed';
      const resultStatus: OutboxResult['status'] = classified.outcome === 'unknown'
        ? 'unknown'
        : retry ? 'retry' : 'failed';
      const nextAttemptAt = retry
        ? new Date(now.getTime() + (classified.retryAfterSeconds ?? retryDelayMs(claimed.attempts)))
        : null;
      await finishAttempt(claimed, {
        outcome: classified.outcome,
        status,
        errorCode: classified.httpStatus === 429 ? '429' : classified.errorCode,
        attemptErrorCode: classified.errorCode,
        httpStatus: classified.httpStatus,
        nextAttemptAt,
        now,
        startedAt,
      });
      results.push({ id: claimed.id, status: resultStatus });
    }
  }
  return results;
}

async function claimOutboxMessage(
  candidate: Awaited<ReturnType<typeof prisma.whatsapp_messages.findMany>>[number],
  now: Date,
): Promise<ClaimedOutboxMessage | null> {
  const lockToken = randomUUID();
  return prisma.$transaction(async (tx) => {
    const updated = await tx.whatsapp_messages.updateMany({
      where: {
        id: candidate.id,
        attempts: candidate.attempts,
        status: { in: ['queued', 'pending'] },
        idempotency_key: { not: null },
        OR: [{ next_attempt_at: null }, { next_attempt_at: { lte: now } }],
      },
      data: {
        status: 'sending',
        attempts: { increment: 1 },
        locked_at: now,
        lock_token: lockToken,
        next_attempt_at: null,
        updated_at: now,
      },
    });
    if (updated.count !== 1) return null;
    const message = await tx.whatsapp_messages.findUnique({
      where: { id: candidate.id },
      include: { threads: { select: { last_inbound_at: true } } },
    });
    if (!message || message.lock_token !== lockToken) return null;

    // The message row is locked by the update above, so attempt numbers are
    // serialized per message. Derive the next number from the immutable history
    // instead of message.attempts, which may be lower after manual reprocessing.
    const latestAttempt = await tx.whatsapp_delivery_attempts.aggregate({
      where: { message_id: message.id },
      _max: { attempt_no: true },
    });
    const deliveryAttemptNo = (latestAttempt._max.attempt_no ?? 0) + 1;

    await tx.whatsapp_delivery_attempts.create({
      data: {
        message_id: message.id,
        attempt_no: deliveryAttemptNo,
        outcome: 'sending',
        started_at: now,
      },
    });
    return { ...message, delivery_attempt_no: deliveryAttemptNo };
  });
}

async function finishAttempt(
  message: ClaimedOutboxMessage,
  result: {
    outcome: 'accepted' | 'rejected' | 'unknown';
    status: 'accepted' | 'queued' | 'failed' | 'unknown';
    errorCode?: string;
    attemptErrorCode?: string;
    httpStatus?: number;
    providerMessageId?: string;
    nextAttemptAt?: Date | null;
    startedAt?: Date;
    now: Date;
  },
) {
  await prisma.$transaction(async (tx) => {
    const updated = await tx.whatsapp_messages.updateMany({
      where: { id: message.id, status: 'sending', lock_token: message.lock_token },
      data: {
        status: result.status,
        provider_message_id: result.providerMessageId,
        accepted_at: result.status === 'accepted' ? result.now : null,
        error_code: result.errorCode ?? null,
        error_message: result.errorCode ? 'WhatsApp delivery attempt did not complete.' : null,
        next_attempt_at: result.nextAttemptAt ?? null,
        locked_at: null,
        lock_token: null,
        ...(result.status === 'failed' ? { failed_at: result.now } : {}),
        updated_at: result.now,
      },
    });
    if (updated.count !== 1) return;
    if (result.status === 'accepted' && message.thread_id) {
      await tx.whatsapp_threads.update({
        where: { id: message.thread_id },
        data: { last_message_at: result.now, last_outbound_at: result.now },
      });
    }
    await tx.whatsapp_delivery_attempts.update({
      where: {
        message_id_attempt_no: {
          message_id: message.id,
          attempt_no: message.delivery_attempt_no,
        },
      },
      data: {
        outcome: result.outcome,
        provider_message_id: result.providerMessageId,
        error_code: result.attemptErrorCode ?? result.errorCode ?? null,
        http_status: result.httpStatus ?? null,
        finished_at: result.now,
        latency_ms: Math.max(0, result.now.getTime() - (result.startedAt ?? result.now).getTime()),
      },
    });
  });
}

async function markExpiredSendsUnknown(now: Date) {
  const expiredBefore = new Date(now.getTime() - OUTBOX_LEASE_MS);
  const expired = await prisma.whatsapp_messages.findMany({
    where: { status: 'sending', locked_at: { lt: expiredBefore } },
    select: { id: true, attempts: true, lock_token: true },
    take: 100,
  });
  for (const message of expired) {
    await prisma.$transaction(async (tx) => {
      const updated = await tx.whatsapp_messages.updateMany({
        where: {
          id: message.id,
          status: 'sending',
          lock_token: message.lock_token,
          locked_at: { lt: expiredBefore },
        },
        data: {
          status: 'unknown',
          error_code: 'outcome_unknown',
          error_message: 'The provider outcome is unknown; automatic retry is disabled.',
          locked_at: null,
          lock_token: null,
          updated_at: now,
        },
      });
      if (updated.count !== 1) return;
      await tx.whatsapp_delivery_attempts.updateMany({
        where: { message_id: message.id, outcome: 'sending', finished_at: null },
        data: { outcome: 'unknown', error_code: 'outcome_unknown', finished_at: now },
      });
    });
  }
}

function readTemplate(metadata: Prisma.JsonValue | null) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    throw new WhatsAppProviderError('Approved template data is missing.', 'rejected', 'template_invalid');
  }
  const template = (metadata as Record<string, unknown>).template;
  if (!template || typeof template !== 'object' || Array.isArray(template)) {
    throw new WhatsAppProviderError('Approved template data is missing.', 'rejected', 'template_invalid');
  }
  const value = template as Record<string, unknown>;
  const approved = approvedTemplatesFromEnv().some(
    (item) => item.name === value.name && item.language === value.language,
  );
  if (!approved || typeof value.name !== 'string' || typeof value.language !== 'string') {
    throw new WhatsAppProviderError('WhatsApp template is not approved.', 'rejected', 'template_not_approved');
  }
  return {
    name: value.name,
    language: value.language,
    ...(Array.isArray(value.components)
      ? { components: value.components as Array<Record<string, unknown>> }
      : {}),
  };
}

function classifyProviderError(error: unknown) {
  if (error instanceof WhatsAppProviderError) {
    return {
      outcome: error.outcome,
      errorCode: error.errorCode,
      retryable: error.retryable,
      httpStatus: error.httpStatus,
      retryAfterSeconds: error.retryAfterSeconds ? error.retryAfterSeconds * 1000 : undefined,
    };
  }
  return {
    outcome: 'unknown' as const,
    errorCode: 'provider_outcome_unknown',
    retryable: false,
    httpStatus: undefined,
    retryAfterSeconds: undefined,
  };
}

function retryDelayMs(attempt: number) {
  return Math.min(30_000 * 2 ** Math.max(attempt - 1, 0), 60 * 60_000);
}

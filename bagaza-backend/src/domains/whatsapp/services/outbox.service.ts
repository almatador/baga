import { Prisma } from '@prisma/client';
import { prisma } from '../../../core/database/index.js';

/**
 * WhatsApp outbox.
 *
 * Customer-facing notifications are written to `whatsapp_messages` with
 * sender=bot, status=pending. The worker drains that queue with the same
 * Baileys socket that receives messages; the API never blocks on WhatsApp.
 */

export type OutboxSender = (jid: string, text: string) => Promise<unknown>;

export type QueuedMessage = {
  id: number;
  phone: string;
  message: string;
  metadata: Prisma.JsonValue | null;
};

export type OutboxResult = {
  id: number;
  status: 'sent' | 'failed' | 'retry';
  error?: string;
};

const MAX_ATTEMPTS = 3;

/** +201012345678 → 201012345678@s.whatsapp.net */
export function jidFromPhone(phone: string): string | null {
  const digits = String(phone).replace(/\D/g, '');
  if (digits.length < 10) return null;
  return `${digits}@s.whatsapp.net`;
}

export async function queueWhatsappMessage(input: {
  phone: string | null;
  message: string;
  metadata?: Record<string, unknown> | null;
}): Promise<QueuedMessage | null> {
  const phone = input.phone?.trim();
  if (!phone || !jidFromPhone(phone)) return null;

  return prisma.whatsapp_messages.create({
    data: {
      phone,
      message: input.message,
      sender: 'bot',
      status: 'pending',
      metadata: (input.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
    },
  }) as Promise<QueuedMessage>;
}

async function attemptsOf(metadata: Prisma.JsonValue | null): Promise<number> {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return 0;
  const value = (metadata as Record<string, unknown>).attempts;
  return Number.isFinite(Number(value)) ? Number(value) : 0;
}

/**
 * Sends up to `max` pending customer messages. A failure keeps the row pending
 * for two more attempts; after that it is marked failed and never retried.
 */
export async function drainOutbox(
  send: OutboxSender,
  options: { max?: number } = {},
): Promise<OutboxResult[]> {
  const max = options.max ?? 20;
  const pending = await prisma.whatsapp_messages.findMany({
    where: { sender: 'bot', status: 'pending', phone: { not: null } },
    orderBy: { created_at: 'asc' },
    take: max,
  });

  const results: OutboxResult[] = [];

  for (const row of pending) {
    const jid = jidFromPhone(row.phone ?? '');
    if (!jid) {
      await prisma.whatsapp_messages.update({
        where: { id: row.id },
        data: { status: 'failed' },
      });
      results.push({ id: row.id, status: 'failed', error: 'invalid phone' });
      continue;
    }

    try {
      await send(jid, row.message);
      await prisma.whatsapp_messages.update({
        where: { id: row.id },
        data: {
          status: 'sent',
          metadata: mergeMetadata(row.metadata, { sent_at: new Date().toISOString() }),
        },
      });
      results.push({ id: row.id, status: 'sent' });
    } catch (error) {
      const attempts = (await attemptsOf(row.metadata)) + 1;
      const message = error instanceof Error ? error.message : String(error);
      await prisma.whatsapp_messages.update({
        where: { id: row.id },
        data: {
          status: attempts >= MAX_ATTEMPTS ? 'failed' : 'pending',
          metadata: mergeMetadata(row.metadata, {
            attempts,
            last_error: message.slice(0, 500),
            last_attempt_at: new Date().toISOString(),
          }),
        },
      });
      results.push({
        id: row.id,
        status: attempts >= MAX_ATTEMPTS ? 'failed' : 'retry',
        error: message,
      });
    }
  }

  return results;
}

function mergeMetadata(
  existing: Prisma.JsonValue | null,
  patch: Record<string, unknown>,
): Prisma.InputJsonValue {
  const base =
    existing && typeof existing === 'object' && !Array.isArray(existing)
      ? (existing as Record<string, unknown>)
      : {};
  return { ...base, ...patch } as Prisma.InputJsonValue;
}

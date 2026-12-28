import { env } from '../../../core/config/env.js';
import { prisma } from '../../../core/database/index.js';
import { Prisma } from '@prisma/client';
import {
  normalizeRetentionPolicy,
  retentionCutoff,
  type WhatsAppRetentionPolicy,
} from './retention-policy.js';

export type { WhatsAppRetentionPolicy };

export function whatsappRetentionPolicy(): WhatsAppRetentionPolicy {
  return normalizeRetentionPolicy({
    messageContentDays: env.WHATSAPP_MESSAGE_CONTENT_RETENTION_DAYS,
    deliveryMetadataDays: env.WHATSAPP_DELIVERY_METADATA_RETENTION_DAYS,
    webhookMetadataDays: env.WHATSAPP_WEBHOOK_METADATA_RETENTION_DAYS,
  });
}

export async function redactExpiredWhatsAppData(
  policy = whatsappRetentionPolicy(),
  now = new Date(),
) {
  const counts = { messageContent: 0, deliveryMetadata: 0, webhookMetadata: 0 };
  if (!policy.messageContentDays && !policy.deliveryMetadataDays && !policy.webhookMetadataDays) {
    return counts;
  }

  if (policy.messageContentDays) {
    const result = await prisma.whatsapp_messages.updateMany({
      where: {
        created_at: { lt: retentionCutoff(now, policy.messageContentDays) },
        content_redacted_at: null,
        status: { in: ['received', 'accepted', 'sent', 'delivered', 'read', 'failed', 'unknown'] },
      },
      data: { message: '', metadata: Prisma.DbNull, content_redacted_at: now, updated_at: now },
    });
    counts.messageContent = result.count;
  }

  if (policy.deliveryMetadataDays) {
    const expiredBefore = retentionCutoff(now, policy.deliveryMetadataDays);
    const messages = await prisma.whatsapp_messages.updateMany({
      where: {
        updated_at: { lt: expiredBefore },
        delivery_redacted_at: null,
        status: { in: ['accepted', 'sent', 'delivered', 'read', 'failed', 'unknown'] },
      },
      data: {
        provider_message_id: null,
        error_code: null,
        error_message: null,
        metadata: Prisma.DbNull,
        delivery_redacted_at: now,
        updated_at: now,
      },
    });
    const attempts = await prisma.whatsapp_delivery_attempts.updateMany({
      where: { created_at: { lt: expiredBefore }, delivery_redacted_at: null },
      data: {
        provider_message_id: null,
        error_code: null,
        http_status: null,
        latency_ms: null,
        delivery_redacted_at: now,
      },
    });
    counts.deliveryMetadata = messages.count + attempts.count;
  }

  if (policy.webhookMetadataDays) {
    const result = await prisma.whatsapp_events.updateMany({
      where: {
        created_at: { lt: retentionCutoff(now, policy.webhookMetadataDays) },
        status: { in: ['processed', 'dead'] },
        redacted_at: null,
      },
      data: {
        payload: Prisma.DbNull,
        sender_jid: null,
        chat_jid: null,
        thread_id: null,
        customer_id: null,
        error: null,
        redacted_at: now,
      },
    });
    counts.webhookMetadata = result.count;
  }

  return counts;
}

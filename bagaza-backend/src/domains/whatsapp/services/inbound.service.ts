import { Prisma } from '@prisma/client';
import { prisma } from '../../../core/database/index.js';
import { money, moneyToString } from '../../../core/utils/money.js';
import { intakeMessage } from '../../orders/services/intake.service.js';
import type { Actor } from '../../orders/services/orders.service.js';

/**
 * Transport-agnostic WhatsApp inbound handler.
 *
 * The Baileys worker (or any other transport) only has to translate a raw socket
 * event into `InboundMessage` and provide a `reply` function. Everything else —
 * idempotency, phone normalisation, order intake, confirmation text, audit rows —
 * lives here and is fully testable without WhatsApp.
 */

export type InboundMessage = {
  waMessageId: string;
  chatJid: string;
  senderJid: string;
  text: string;
  isGroup?: boolean;
  fromMe?: boolean;
  timestamp?: number;
  pushName?: string;
};

export type ReplySender = (chatJid: string, text: string) => Promise<void>;

export type InboundResult =
  | { status: 'duplicate' }
  | { status: 'ignored'; reason: string }
  | { status: 'needs_info'; questions: string[]; reply: string | null }
  | { status: 'created'; orderId: number; orderNumber: string | null; reply: string | null }
  | { status: 'failed'; error: string };

export async function handleInbound(
  message: InboundMessage,
  reply: ReplySender,
  actor: Actor = { type: 'system', id: null },
): Promise<InboundResult> {
  const created = await insertEvent(message);
  if (!created) return { status: 'duplicate' };

  try {
    if (message.fromMe) {
      return await finish(message.waMessageId, { status: 'ignored', reason: 'message sent by the bot' });
    }

    const text = message.text?.trim() ?? '';
    if (!text) {
      return await finish(message.waMessageId, { status: 'ignored', reason: 'empty message' });
    }

    const phone = phoneFromJid(message.senderJid);
    const outcome = await intakeMessage(
      {
        text,
        phone: phone ?? undefined,
        source: message.isGroup ? 'group' : 'dm',
      },
      actor,
    );

    if (outcome.kind === 'ignored') {
      return await finish(message.waMessageId, { status: 'ignored', reason: outcome.reason });
    }

    if (outcome.kind === 'needs_info') {
      const body = outcome.questions.join('\n');
      await reply(message.chatJid, body);
      await logOutbound(phone, body);
      return await finish(message.waMessageId, {
        status: 'needs_info',
        questions: outcome.questions,
        reply: body,
      });
    }

    const order = outcome.order as {
      id: number;
      order_number: string | null;
      total_price: Prisma.Decimal;
      status: string;
    };

    const body = confirmationMessage({
      orderNumber: order.order_number,
      productName: outcome.parsed.productName,
      color: outcome.parsed.color,
      size: outcome.parsed.size,
      quantity: outcome.parsed.quantity,
      total: moneyToString(money(order.total_price)),
    });

    await reply(message.chatJid, body);
    await logOutbound(phone, body);

    return await finish(message.waMessageId, {
      status: 'created',
      orderId: order.id,
      orderNumber: order.order_number,
      reply: body,
    });
  } catch (error) {
    const messageText = error instanceof Error ? error.message : String(error);
    await prisma.whatsapp_events.update({
      where: { wa_message_id: message.waMessageId },
      data: { error: messageText.slice(0, 1000) },
    });
    return { status: 'failed', error: messageText };
  }
}

/** Inserts the raw event exactly once. Returns false when it is a replay. */
async function insertEvent(message: InboundMessage): Promise<boolean> {
  try {
    await prisma.whatsapp_events.create({
      data: {
        wa_message_id: message.waMessageId,
        direction: message.fromMe ? 'out' : 'in',
        chat_jid: message.chatJid,
        sender_jid: message.senderJid,
        payload: {
          text: message.text,
          isGroup: Boolean(message.isGroup),
          pushName: message.pushName ?? null,
          timestamp: message.timestamp ?? null,
        } as Prisma.InputJsonValue,
      },
    });
    return true;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return false;
    }
    throw error;
  }
}

async function finish(waMessageId: string, result: InboundResult): Promise<InboundResult> {
  await prisma.whatsapp_events.update({
    where: { wa_message_id: waMessageId },
    data: { processed_at: new Date() },
  });
  return result;
}

async function logOutbound(phone: string | null, body: string) {
  if (!phone) return;
  try {
    await prisma.whatsapp_messages.create({
      data: { phone, message: body, sender: 'bot', status: 'sent' },
    });
  } catch {
    // Logging must never break the customer reply.
  }
}

/** 201012345678@s.whatsapp.net → +201012345678 */
export function phoneFromJid(jid: string): string | null {
  const user = String(jid).split('@')[0]?.split(':')[0] ?? '';
  const digits = user.replace(/\D/g, '');
  if (digits.length < 10) return null;
  return `+${digits}`;
}

export function confirmationMessage(input: {
  orderNumber: string | null;
  productName: string;
  color: string;
  size: string;
  quantity: number;
  total: string;
}): string {
  const ref = input.orderNumber ? ` رقم ${input.orderNumber}` : '';
  const variant = [input.color, input.size].filter(Boolean).join(' - ');
  return [
    `تم تسجيل طلبك${ref} ✅`,
    `${input.productName}${variant ? ` (${variant})` : ''} × ${input.quantity}`,
    `الإجمالي: ${input.total} ج.م`,
    '',
    'هيتواصل معاك فريقنا لتأكيد العنوان وميعاد التوصيل.',
  ].join('\n');
}

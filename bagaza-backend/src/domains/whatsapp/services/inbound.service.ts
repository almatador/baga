import { Prisma } from '@prisma/client';
import { prisma } from '../../../core/database/index.js';
import { money, moneyToString } from '../../../core/utils/money.js';
import { createOrder, type Actor } from '../../orders/services/orders.service.js';
import { loadCatalog } from '../../orders/services/intake.service.js';
import {
  buildClarificationQuestions,
  parseOrderMessage,
  type CatalogProduct,
} from '../../orders/services/intake.parser.js';
import { notifyQuietly } from '../../notifications/services/notifications.service.js';
import {
  addressPrompt,
  clearConversation,
  extractAddress,
  getConversation,
  isCancelMessage,
  looksLikeAddress,
  saveConversation,
  type ConversationDraft,
} from './conversation.service.js';
import { planInboundAutoReply } from './auto-reply.service.js';
import { queueAutomationTemplate } from './control-center.service.js';

/**
 * Transport-agnostic WhatsApp inbound handler.
 *
 * A provider adapter only has to translate a verified webhook event into
 * `InboundMessage` and provide a `reply` function. Everything else —
 * idempotency, phone normalisation, multi-turn clarification, address capture,
 * order intake, confirmation text, audit rows — lives here and is fully
 * testable without WhatsApp.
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
  | { status: 'ignored'; reason: string; reply?: string | null }
  | { status: 'needs_info'; questions: string[]; reply: string | null }
  | { status: 'awaiting_address'; reply: string }
  | { status: 'cancelled'; reply: string }
  | { status: 'created'; orderId: number; orderNumber: string | null; reply: string | null }
  | { status: 'failed'; error: string };

export function shouldRecordOutboundDelivery(simulation: boolean): boolean {
  return !simulation;
}

export async function handleInbound(
  message: InboundMessage,
  reply: ReplySender,
  actor: Actor = { type: 'system', id: null },
  options: { simulation?: boolean } = {},
): Promise<InboundResult> {
  const created = await insertEvent(message);
  if (!created) return { status: 'duplicate' };

  try {
    if (message.fromMe) {
      return await finish(message.waMessageId, {
        status: 'ignored',
        reason: 'message sent by the bot',
      });
    }

    const text = message.text?.trim() ?? '';
    if (!text) {
      return await finish(message.waMessageId, { status: 'ignored', reason: 'empty message' });
    }

    const phone = phoneFromJid(message.senderJid);
    if (!phone) {
      return await finish(message.waMessageId, {
        status: 'ignored',
        reason: 'cannot resolve a phone number for this sender',
      });
    }

    if (isCancelMessage(text)) {
      await clearConversation(phone);
      const body = 'تمام، لغيت الطلب الحالي 👍\nلما تحب تطلب ابعت كود المنتج + اللون + المقاس.';
      await reply(message.chatJid, body);
      if (!options.simulation) await logOutbound(phone, body);
      return await finish(message.waMessageId, { status: 'cancelled', reply: body });
    }

    const conversation = await getConversation(phone);
    const source: 'dm' | 'group' = message.isGroup ? 'group' : 'dm';
    const catalog = await loadCatalog();

    // ── 1. We asked for the address: this message is the answer. ─────────────
    if (conversation?.stage === 'awaiting_address') {
      const fresh = parseOrderMessage(text, catalog);

      if (fresh.matched) {
        // The customer ignored the address question and started a new order.
        await clearConversation(phone);
        return await completeOrClarify({
          parsed: fresh,
          text,
          phone,
          chatJid: message.chatJid,
          source,
          customerName: message.pushName,
          actor,
          reply,
          waMessageId: message.waMessageId,
          catalog,
          simulation: options.simulation,
        });
      }

      const address = extractAddress(text);
      if (!address) {
        await saveConversation(phone, message.chatJid, 'awaiting_address', conversation.draft);
        const body = addressPrompt();
        await reply(message.chatJid, body);
        if (!options.simulation) await logOutbound(phone, body);
        return await finish(message.waMessageId, { status: 'awaiting_address', reply: body });
      }

      const order = await createFromDraft(conversation.draft, phone, address, message.pushName, actor);
      await clearConversation(phone);
      const body = confirmationMessage({
        orderNumber: order.order_number,
        productName: conversation.draft.productName,
        color: conversation.draft.color,
        size: conversation.draft.size,
        quantity: conversation.draft.quantity,
        total: moneyToString(money(order.total_price)),
        address,
        channel: source,
      });
      await reply(message.chatJid, body);
      if (!options.simulation) await logOutbound(phone, body);
      return await finish(message.waMessageId, {
        status: 'created',
        orderId: order.id,
        orderNumber: order.order_number,
        reply: body,
      });
    }

    // ── 2. Continue an unfinished clarification, or start from this message. ─
    let mergedText = text;
    let parsed = parseOrderMessage(text, catalog);

    if (!parsed.matched && conversation?.stage === 'awaiting_variant') {
      mergedText = `${conversation.draft.text} ${text}`;
      parsed = parseOrderMessage(mergedText, catalog);
    }

    if (!parsed.matched) {
      // DMs get real customer service: greeting, catalogue, price, order status,
      // complaints and a safe fallback. Groups stay quiet unless it is an order.
      if (!message.isGroup) {
        const handled = await respondToIntent({
          text,
          phone,
          chatJid: message.chatJid,
          pushName: message.pushName,
          reply,
          simulation: options.simulation,
        });
        return await finish(message.waMessageId, handled);
      }
      return await finish(message.waMessageId, { status: 'ignored', reason: parsed.reason });
    }

    return await completeOrClarify({
      parsed,
      text: mergedText,
      phone,
      chatJid: message.chatJid,
      source,
      customerName: message.pushName,
      actor,
      reply,
      waMessageId: message.waMessageId,
      catalog,
      simulation: options.simulation,
    });
  } catch {
    await prisma.whatsapp_events.update({
      where: { wa_message_id: message.waMessageId },
      data: { error: 'inbound_processing_failed' },
    });
    return { status: 'failed', error: 'Inbound message processing failed.' };
  }
}

async function respondToIntent(input: {
  text: string;
  phone: string;
  chatJid: string;
  pushName?: string;
  reply: ReplySender;
  simulation?: boolean;
}): Promise<InboundResult> {
  const plan = await planInboundAutoReply({
    text: input.text,
    phone: input.phone,
    pushName: input.pushName,
  });

  if (plan.type === 'ignored') {
    return { status: 'ignored', reason: plan.reason };
  }

  if (plan.type === 'template') {
    if (!input.simulation) {
      await queueAutomationTemplate({
        phone: input.phone,
        chatJid: input.chatJid,
        name: plan.name,
        language: plan.language,
      });
    }
    return {
      status: 'ignored',
      reason: plan.reason,
      reply: `قالب WhatsApp: ${plan.name}`,
    };
  }

  if (plan.notification) await notifyQuietly(plan.notification);
  await input.reply(input.chatJid, plan.text);
  if (!input.simulation) await logOutbound(input.phone, plan.text);
  return { status: 'ignored', reason: plan.reason, reply: plan.text };
}

async function completeOrClarify(input: {
  parsed: Extract<ReturnType<typeof parseOrderMessage>, { matched: true }>;
  text: string;
  phone: string;
  chatJid: string;
  source: 'dm' | 'group';
  customerName?: string;
  actor: Actor;
  reply: ReplySender;
  waMessageId: string;
  catalog: CatalogProduct[];
  simulation?: boolean;
}): Promise<InboundResult> {
  const { parsed, phone, chatJid } = input;

  const draft: ConversationDraft = {
    text: input.text,
    productId: parsed.productId,
    variantId: parsed.variantId,
    quantity: parsed.quantity,
    code: parsed.code,
    productName: parsed.productName,
    color: parsed.color,
    size: parsed.size,
    source: input.source,
    groupId: null,
  };

  if (parsed.missing.length) {
    await saveConversation(phone, chatJid, 'awaiting_variant', draft);
    const questions = buildClarificationQuestions(parsed, input.catalog);
    const body = questions.join('\n');
    await input.reply(chatJid, body);
    if (!input.simulation) await logOutbound(phone, body);
    return await finish(input.waMessageId, {
      status: 'needs_info',
      questions,
      reply: body,
    });
  }

  const customer = await prisma.customers.findUnique({ where: { phone } });
  const address =
    extractAddressFromMessage(input.text) ?? customer?.address ?? null;

  // DMs need an address before the order is created. Groups: the team follows up privately.
  if (input.source === 'dm' && !address) {
    await saveConversation(phone, chatJid, 'awaiting_address', draft);
    const body = addressPrompt();
    await input.reply(chatJid, body);
    if (!input.simulation) await logOutbound(phone, body);
    return await finish(input.waMessageId, { status: 'awaiting_address', reply: body });
  }

  const order = await createFromDraft(draft, phone, address, input.customerName, input.actor);
  await clearConversation(phone);

  const body = confirmationMessage({
    orderNumber: order.order_number,
    productName: parsed.productName,
    color: parsed.color,
    size: parsed.size,
    quantity: parsed.quantity,
    total: moneyToString(money(order.total_price)),
    address,
    channel: input.source,
  });
  await input.reply(chatJid, body);
  if (!input.simulation) await logOutbound(phone, body);

  return await finish(input.waMessageId, {
    status: 'created',
    orderId: order.id,
    orderNumber: order.order_number,
    reply: body,
  });
}

async function createFromDraft(
  draft: ConversationDraft,
  phone: string,
  address: string | null,
  customerName: string | undefined,
  actor: Actor,
) {
  const { order } = await createOrder(
    {
      customer: { phone, name: customerName },
      source: draft.source,
      group_id: draft.groupId,
      address,
      note: `WhatsApp intake · كود ${draft.code} · رسالة: ${draft.text.slice(0, 400)}`,
      items: [{ variant_id: draft.variantId, quantity: draft.quantity }],
    },
    actor,
  );
  return order as {
    id: number;
    order_number: string | null;
    total_price: Prisma.Decimal;
    status: string;
  };
}

function extractAddressFromMessage(text: string): string | null {
  return looksLikeAddress(text) ? extractAddress(text) : null;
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
  address?: string | null;
  channel?: 'dm' | 'group';
}): string {
  const ref = input.orderNumber ? ` رقم ${input.orderNumber}` : '';
  const variant = [input.color, input.size].filter(Boolean).join(' - ');
  const lines = [
    `تم تسجيل طلبك${ref} ✅`,
    `${input.productName}${variant ? ` (${variant})` : ''} × ${input.quantity}`,
    `الإجمالي: ${input.total} ج.م`,
  ];

  if (input.address) lines.push(`العنوان: ${input.address}`);
  lines.push('');
  lines.push(
    input.channel === 'group'
      ? 'هنتواصل معاك على الخاص لتأكيد العنوان وميعاد التوصيل.'
      : 'هيتواصل معاك فريقنا لتأكيد ميعاد التوصيل.',
  );

  return lines.join('\n');
}

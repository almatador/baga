import { Prisma } from '@prisma/client';
import { prisma } from '../../../core/database/index.js';
import { money, moneyToString } from '../../../core/utils/money.js';
import { createOrder, type Actor } from '../../orders/services/orders.service.js';
import { loadCatalog } from '../../orders/services/intake.service.js';
import {
  buildClarificationQuestions,
  normalizeText,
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
import {
  queueAutomationTemplate,
  resolveAutomationDecision,
} from './control-center.service.js';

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

type CustomerIntent =
  | 'greeting'
  | 'catalog'
  | 'price'
  | 'status'
  | 'complaint'
  | 'thanks'
  | 'unknown';

const ORDER_STATUS_LABELS: Record<string, string> = {
  draft: 'مسودة',
  needs_info: 'محتاج بيانات',
  awaiting_supplier: 'بانتظار تأكيد المورد',
  awaiting_admin: 'بانتظار اعتماد الإدارة',
  confirmed: 'تم التأكيد',
  preparing: 'قيد التجهيز',
  ready: 'جاهز للتوصيل',
  out_for_delivery: 'مع مندوب التوصيل',
  delivered: 'تم التسليم',
  cancelled: 'ملغي',
  returned: 'مرتجع',
};

const GREETING_RE =
  /^(?:السلام عليكم|سلام عليكم|مرحبا|مرحبا بكم|اهلا|اهلا بيك|هلا|هاي|hello|hi|hey|صباح الخير|مساء الخير|ازيك|ازيكم|عامل ايه|عامله ايه)[\s!.,،؟?]*$/;
const COMPLAINT_RE =
  /(?:شكوي|شكوى|زعلان|مش راضي|مش عاجبني|سيء|وحش|تاخير|متاخر|محدش رد|مفيش رد|خدمه سييه|خدمة سيئة|عايز اتكلم مع|عاوز اتكلم مع|موظف|بشري|human|agent|مشكله|مشكلة)/;
const STATUS_RE =
  /(?:طلبي|الطلب|طلب|اوردر|order).*(?:فين|وصل|وصلني|حاله|حالة|تتبع|متاخر|تاخير)|(?:حاله|حالة|وضع)\s*(?:الطلب|طلبي|طلب|الاوردر)|order status|track order/;
const THANKS_RE = /(?:شكرا|شكرا جدا|تسلم|تسلمي|ميرسي|thanks|thank you|جزاك الله)/;
const CATALOG_RE = /(?:منتجات|كتالوج|الاسعار|اسعار|عرض|عروض|عايز اشتري|عاوز اشتري|عايز اطلب|عاوز اطلب)/;
const PRICE_RE = /(?:بكام|بكم|سعر|كام|price|عندكم|متاح|متوفر|موجود|الوان|مقاسات|شنط|شنطه)/;

const NAME_STOP_WORDS = new Set([
  'بكام',
  'بكم',
  'سعر',
  'كام',
  'عندكم',
  'متاح',
  'متوفر',
  'موجود',
  'منتج',
  'المنتج',
  'منتجات',
  'شنطه',
  'شنط',
  'حقيبه',
  'حقائب',
  'لون',
  'الوان',
  'مقاس',
  'مقاسات',
  'عايز',
  'عاوز',
  'ممكن',
  'لو',
  'سمحت',
  'من',
  'في',
  'علي',
  'عن',
  'ايه',
  'اللي',
]);

function detectIntent(text: string): CustomerIntent {
  const normalized = normalizeText(text);
  if (COMPLAINT_RE.test(normalized)) return 'complaint';
  if (STATUS_RE.test(normalized)) return 'status';
  if (THANKS_RE.test(normalized)) return 'thanks';
  if (GREETING_RE.test(normalized)) return 'greeting';
  if (CATALOG_RE.test(normalized)) return 'catalog';
  if (PRICE_RE.test(normalized)) return 'price';
  return 'unknown';
}

async function respondToIntent(input: {
  text: string;
  phone: string;
  chatJid: string;
  pushName?: string;
  reply: ReplySender;
  simulation?: boolean;
}): Promise<InboundResult> {
  const intent = detectIntent(input.text);

  if (await isBotRateLimited(input.phone)) {
    return { status: 'ignored', reason: 'bot rate limit' };
  }

  // Control Center automation (006) is optional: missing tables return null
  // and the legacy intent bot below stays unchanged.
  const automation = await resolveAutomationDecision({
    text: input.text,
    isGreeting: intent === 'greeting',
  });
  if (automation) {
    if (automation.type === 'template') {
      if (!input.simulation) {
        await queueAutomationTemplate({
          phone: input.phone,
          chatJid: input.chatJid,
          name: automation.name,
          language: automation.language,
        });
      }
      return {
        status: 'ignored',
        reason: 'automation:keyword_template',
        reply: `قالب WhatsApp: ${automation.name}`,
      };
    }
    await input.reply(input.chatJid, automation.text);
    if (!input.simulation) await logOutbound(input.phone, automation.text);
    return { status: 'ignored', reason: `automation:${automation.source}`, reply: automation.text };
  }

  let body: string;

  switch (intent) {
    case 'complaint':
      body = [
        'وصلتنا شكوتك 🙏',
        'فريق خدمة العملاء هيراجعها ويتواصل معاك في أقرب وقت.',
        'لو عندك رقم طلب ابعتهولنا هنا عشان نسرّع المتابعة.',
      ].join('\n');
      await notifyQuietly({
        type: 'system',
        title: `شكوى عميل${input.pushName ? `: ${input.pushName}` : ''}`,
        body: `${input.phone}\n${input.text.slice(0, 600)}`,
        refType: 'customer',
        refId: input.phone,
      });
      break;

    case 'status': {
      const order = await latestOrderForPhone(input.phone);
      body = order
        ? [
            `آخر طلب ليك: ${order.order_number ?? order.id}`,
            `الحالة: ${ORDER_STATUS_LABELS[order.status ?? ''] ?? order.status ?? 'غير محددة'}`,
            `الإجمالي: ${moneyToString(money(order.total_price))} ج.م`,
            'لو محتاج تعديل أو استفسار تاني، ابعتلنا هنا.',
          ].join('\n')
        : [
            'مفيش طلب مسجل على الرقم ده 🙏',
            'لو طلبت من رقم تاني، ابعتلنا رقم الطلب أو الرقم اللي طلبت بيه.',
            'وللطلب: ابعت كود المنتج + اللون + المقاس + العدد.',
          ].join('\n');
      break;
    }

    case 'thanks':
      body = 'العفو ❤️ نورت BAGAZA — لو احتجت أي حاجة إحنا هنا.';
      break;

    case 'greeting':
      body = [
        'أهلًا بيك في BAGAZA 👜',
        'شنط وحقائب مختارة بعناية، وتوصيل لباب البيت.',
        '',
        'عشان تطلب: ابعت كود المنتج + اللون + المقاس + العدد.',
        'مثال: BGZ-P12 أسود M عدد 1',
        'اكتب "منتجات" تشوف المتاح والأسعار، أو "حالة طلب" تتابع طلبك.',
      ].join('\n');
      break;

    case 'catalog':
    case 'price': {
      const products = await loadShowcase();
      const match = findShowcaseProduct(input.text, products);
      if (match) {
        body = priceReply(match);
      } else if (products.length) {
        body = [
          '📦 المنتجات المتاحة حاليًا:',
          ...products.slice(0, 8).map(showcaseLine),
          '',
          'للطلب ابعت: الكود + اللون + المقاس + العدد.',
        ].join('\n');
      } else {
        body = 'الكتالوج بيتحدّث حاليًا 🙏 ابعتلنا اسم الشنطة أو كودها وفريقنا هيساعدك.';
      }
      break;
    }

    default:
      body = [
        'مش متأكد إني فهمت قصدك 🙏',
        'للطلب: ابعت كود المنتج + اللون + المقاس + العدد.',
        'اكتب "منتجات" لعرض الأسعار، أو "حالة طلب" لمتابعة طلبك.',
        'ولو محتاج حد من الفريق اكتب "موظف".',
      ].join('\n');
      break;
  }

  await input.reply(input.chatJid, body);
  if (!input.simulation) await logOutbound(input.phone, body);
  return { status: 'ignored', reason: `intent:${intent}`, reply: body };
}

async function isBotRateLimited(phone: string): Promise<boolean> {
  try {
    const count = await prisma.whatsapp_messages.count({
      where: {
        phone,
        sender: 'bot',
        created_at: { gte: new Date(Date.now() - 5 * 60_000) },
      },
    });
    return count >= 20;
  } catch {
    return false;
  }
}

async function latestOrderForPhone(phone: string) {
  const digits = phone.replace(/\D/g, '');
  const candidates = Array.from(
    new Set([phone, digits, `+${digits}`, digits.startsWith('20') ? `0${digits.slice(2)}` : digits]),
  );

  const customer = await prisma.customers.findFirst({
    where: { phone: { in: candidates } },
    select: { id: true },
  });
  if (!customer) return null;

  return prisma.orders.findFirst({
    where: { customer_id: customer.id },
    orderBy: { created_at: 'desc' },
    select: { id: true, order_number: true, status: true, total_price: true },
  });
}

type ShowcaseProduct = {
  code: string | null;
  name: string;
  sell_price: Prisma.Decimal;
  availability_mode: string;
  variants: Array<{
    color: string;
    size: string | null;
    stock_qty: number;
    reserved_qty: number;
  }>;
};

async function loadShowcase(): Promise<ShowcaseProduct[]> {
  try {
    return await prisma.products.findMany({
      // Products without a code still belong in the showcase; the code simply
      // cannot be used for ordering until the admin fills it in.
      where: { status: 'active' },
      orderBy: { id: 'desc' },
      take: 12,
      select: {
        code: true,
        name: true,
        sell_price: true,
        availability_mode: true,
        variants: {
          where: { is_active: true },
          select: { color: true, size: true, stock_qty: true, reserved_qty: true },
        },
      },
    });
  } catch {
    return [];
  }
}

function findShowcaseProduct(text: string, products: ShowcaseProduct[]): ShowcaseProduct | null {
  const normalized = normalizeText(text);

  const byCode = products
    .filter((product) => product.code && normalized.includes(normalizeText(product.code)))
    .sort(
      (left, right) =>
        normalizeText(right.code ?? '').length - normalizeText(left.code ?? '').length,
    )[0];
  if (byCode) return byCode;

  const words = normalized
    .split(/\s+/)
    .filter((word) => word.length >= 3 && !NAME_STOP_WORDS.has(word));
  if (!words.length) return null;

  return (
    products.find((product) => {
      const name = normalizeText(product.name);
      return words.some((word) => name.includes(word));
    }) ?? null
  );
}

function showcaseLine(product: ShowcaseProduct): string {
  const price = moneyToString(money(product.sell_price));
  const label = product.code ? `${product.code} — ${product.name}` : product.name;
  return `• ${label} — ${price} ج.م`;
}

function priceReply(product: ShowcaseProduct): string {
  const available = product.variants
    .filter((variant) => variant.stock_qty - variant.reserved_qty > 0)
    .map((variant) => [variant.color, variant.size].filter(Boolean).join(' '))
    .slice(0, 10);

  const availability =
    available.length > 0
      ? `المتاح: ${available.join('، ')}`
      : product.availability_mode === 'supplier'
        ? 'متاح للطلب من المورد — ابعت اللون والمقاس وهنأكد التوفر.'
        : 'الألوان المتاحة بتتحدّث — ابعت اللون والمقاس وهنأكد لك.';

  const orderHint = product.code
    ? `للطلب ابعت: ${product.code} + اللون + المقاس + العدد`
    : 'للطلب ابعت اسم المنتج + اللون + المقاس + العدد، وفريقنا هيأكد الكود معاك.';

  return [
    product.code ? `${product.code} — ${product.name}` : product.name,
    `السعر: ${moneyToString(money(product.sell_price))} ج.م`,
    availability,
    '',
    orderHint,
  ].join('\n');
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

import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from '../../../core/database/index.js';
import { money, moneyToString } from '../../../core/utils/money.js';
import type { NotificationInput } from '../../notifications/services/notifications.service.js';
import { normalizeText } from '../../orders/services/intake.parser.js';
import { resolveAutomationDecision } from './control-center.service.js';

type Db = PrismaClient | Prisma.TransactionClient;

export type InboundAutoReplyPlan =
  | {
      type: 'text';
      text: string;
      reason: string;
      notification?: NotificationInput;
    }
  | {
      type: 'template';
      name: string;
      language: string;
      reason: string;
    }
  | { type: 'ignored'; reason: string };

export type QueueAutoReplyResult = {
  queued: boolean;
  reason: string;
  notification?: NotificationInput;
};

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

export function detectCustomerIntent(text: string): CustomerIntent {
  const normalized = normalizeText(text);
  if (COMPLAINT_RE.test(normalized)) return 'complaint';
  if (STATUS_RE.test(normalized)) return 'status';
  if (THANKS_RE.test(normalized)) return 'thanks';
  if (GREETING_RE.test(normalized)) return 'greeting';
  if (CATALOG_RE.test(normalized)) return 'catalog';
  if (PRICE_RE.test(normalized)) return 'price';
  return 'unknown';
}

/**
 * Resolves what the bot should reply to an inbound customer message without
 * sending anything. Shared by the simulation/legacy transport and the Meta
 * Cloud inbox worker so both paths make the same decision.
 */
export async function planInboundAutoReply(input: {
  text: string;
  phone: string;
  pushName?: string;
  now?: Date;
  db?: Db;
}): Promise<InboundAutoReplyPlan> {
  const db = input.db ?? prisma;
  const intent = detectCustomerIntent(input.text);

  if (await isBotRateLimited(input.phone, db)) {
    return { type: 'ignored', reason: 'bot rate limit' };
  }

  // Control Center automation (006) is optional: missing tables return null
  // and the legacy intent bot below stays unchanged.
  const automation = await resolveAutomationDecision({
    text: input.text,
    isGreeting: intent === 'greeting',
    now: input.now,
    db,
  });
  if (automation) {
    if (automation.type === 'template') {
      return {
        type: 'template',
        name: automation.name,
        language: automation.language,
        reason: 'automation:keyword_template',
      };
    }
    return {
      type: 'text',
      text: automation.text,
      reason: `automation:${automation.source}`,
    };
  }

  let body: string;
  let notification: NotificationInput | undefined;

  switch (intent) {
    case 'complaint':
      body = [
        'وصلتنا شكوتك 🙏',
        'فريق خدمة العملاء هيراجعها ويتواصل معاك في أقرب وقت.',
        'لو عندك رقم طلب ابعتهولنا هنا عشان نسرّع المتابعة.',
      ].join('\n');
      notification = {
        type: 'system',
        title: `شكوى عميل${input.pushName ? `: ${input.pushName}` : ''}`,
        body: `${input.phone}\n${input.text.slice(0, 600)}`,
        refType: 'customer',
        refId: input.phone,
      };
      break;

    case 'status': {
      const order = await latestOrderForPhone(input.phone, db);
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
      const products = await loadShowcase(db);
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

  return {
    type: 'text',
    text: body,
    reason: `intent:${intent}`,
    ...(notification ? { notification } : {}),
  };
}

export function autoReplyIdempotencyKey(providerMessageId: string): string {
  const digest = createHash('sha256')
    .update(`meta-auto-reply:${providerMessageId}`)
    .digest('hex')
    .slice(0, 48);
  return `auto-reply:${digest}`;
}

/**
 * Queues one customer-service auto-reply in the outbound outbox. The key is
 * derived from the inbound provider message id so retries or duplicate webhook
 * deliveries never produce a second reply. The worker still enforces live-send
 * gating, the 24h service window, and the approved-template allowlist.
 */
export async function queueInboundAutoReply(input: {
  db: Prisma.TransactionClient;
  threadId: number;
  customerId: number | null;
  phone: string;
  providerMessageId: string;
  text: string;
  pushName?: string;
  now?: Date;
}): Promise<QueueAutoReplyResult> {
  const idempotencyKey = autoReplyIdempotencyKey(input.providerMessageId);
  const existing = await input.db.whatsapp_messages.findUnique({
    where: { idempotency_key: idempotencyKey },
    select: { id: true },
  });
  if (existing) return { queued: false, reason: 'already_queued' };

  const plan = await planInboundAutoReply({
    text: input.text,
    phone: input.phone,
    pushName: input.pushName,
    now: input.now,
    db: input.db,
  });
  if (plan.type === 'ignored') {
    return { queued: false, reason: plan.reason };
  }

  const messageType = plan.type === 'template' ? 'template' : 'text';
  const message = plan.type === 'template' ? `قالب WhatsApp: ${plan.name}` : plan.text;
  const metadata: Prisma.InputJsonValue =
    plan.type === 'template'
      ? {
          kind: 'keyword_trigger',
          reason: plan.reason,
          template: { name: plan.name, language: plan.language, components: [] },
        }
      : {
          kind: 'auto_reply',
          reason: plan.reason,
        };

  await input.db.whatsapp_messages.upsert({
    where: { idempotency_key: idempotencyKey },
    update: {},
    create: {
      thread_id: input.threadId,
      customer_id: input.customerId,
      phone: input.phone,
      message,
      message_type: messageType,
      sender: 'bot',
      direction: 'outbound',
      status: 'queued',
      idempotency_key: idempotencyKey,
      metadata,
    },
  });

  return {
    queued: true,
    reason: plan.reason,
    ...(plan.type === 'text' && plan.notification ? { notification: plan.notification } : {}),
  };
}

async function isBotRateLimited(phone: string, db: Db): Promise<boolean> {
  try {
    const count = await db.whatsapp_messages.count({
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

async function latestOrderForPhone(phone: string, db: Db) {
  const digits = phone.replace(/\D/g, '');
  const candidates = Array.from(
    new Set([phone, digits, `+${digits}`, digits.startsWith('20') ? `0${digits.slice(2)}` : digits]),
  );

  const customer = await db.customers.findFirst({
    where: { phone: { in: candidates } },
    select: { id: true },
  });
  if (!customer) return null;

  return db.orders.findFirst({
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

async function loadShowcase(db: Db): Promise<ShowcaseProduct[]> {
  try {
    return await db.products.findMany({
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

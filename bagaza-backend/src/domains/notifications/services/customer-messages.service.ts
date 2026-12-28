import type { Prisma } from '@prisma/client';
import { money, moneyToString } from '../../../core/utils/money.js';
import { approvedTemplatesFromEnv } from '../../whatsapp/services/outbox.service.js';
import {
  normalizeTemplateStatus,
  orderStatusMappingKey,
} from '../../whatsapp/services/control-center.policy.js';

/**
 * Customer-facing order updates.
 *
 * A status change writes one pending WhatsApp message into the outbox. The
 * order transaction must never fail because the customer notification could
 * not be queued, so every insert is best-effort.
 */

const STATUS_MESSAGES: Record<
  string,
  (order: { number: string; total: string | null }) => string
> = {
  confirmed: (order) =>
    [
      `تم تأكيد طلبك رقم ${order.number} ✅`,
      order.total ? `الإجمالي: ${order.total} ج.م` : '',
      'طلبك دخل مرحلة التجهيز، وهنبلغك أول ما يتحرك.',
    ]
      .filter(Boolean)
      .join('\n'),
  preparing: (order) =>
    [`طلبك رقم ${order.number} قيد التجهيز 📦`, 'هنبلغك أول ما يكون جاهزًا للتوصيل.'].join(
      '\n',
    ),
  ready: (order) =>
    [`طلبك رقم ${order.number} جاهز للتوصيل 🚚`, 'مندوبنا هيتواصل معاك لتحديد الميعاد.'].join(
      '\n',
    ),
  out_for_delivery: (order) =>
    [
      `طلبك رقم ${order.number} مع مندوب التوصيل 🛵`,
      order.total ? `يرجى تجهيز مبلغ ${order.total} ج.م عند الاستلام.` : '',
      'لو محتاج تعديل أي حاجة كلمنا هنا.',
    ]
      .filter(Boolean)
      .join('\n'),
  delivered: (order) =>
    [
      `تم تسليم طلبك رقم ${order.number} بنجاح 🎉`,
      'شكرًا لثقتك في BAGAZA — يسعدنا تسمع رأيك في الشنطة.',
    ].join('\n'),
  cancelled: (order) =>
    [
      `تم إلغاء طلبك رقم ${order.number}`,
      'لو الإلغاء جاء بالخطأ أو تحب تطلب بديل، ابعتلنا هنا وهنساعدك.',
    ].join('\n'),
  returned: (order) =>
    [
      `تم تسجيل مرتجع الطلب رقم ${order.number} ✅`,
      'هنراجع المرتجع ونبلغك بخطوات الاسترداد.',
    ].join('\n'),
};

export function buildCustomerStatusMessage(
  status: string,
  order: { orderNumber: string | null; id: number; total: Prisma.Decimal | string | number | null },
): string | null {
  const builder = STATUS_MESSAGES[status];
  if (!builder) return null;

  return builder({
    number: order.orderNumber ?? String(order.id),
    total: order.total == null ? null : moneyToString(money(order.total)),
  });
}

/**
 * Called from `recordHistory` inside the order transaction. Never throws.
 */
export async function queueCustomerStatusMessage(
  tx: Prisma.TransactionClient,
  input: { orderId: number; status: string },
): Promise<void> {
  if (!STATUS_MESSAGES[input.status]) return;

  try {
    if (!(await statusNotificationsEnabled(tx))) return;
    const template = await resolveStatusTemplate(tx, input.status);

    const order = await tx.orders.findUnique({
      where: { id: input.orderId },
      select: {
        id: true,
        order_number: true,
        total_price: true,
        customer_id: true,
        customers: { select: { phone: true } },
      },
    });
    if (!order?.customers?.phone) return;
    const thread = await tx.whatsapp_threads.findFirst({
      where: { customer_id: order.customer_id },
      orderBy: { last_message_at: 'desc' },
      select: { id: true },
    });

    const body = buildCustomerStatusMessage(input.status, {
      id: order.id,
      orderNumber: order.order_number,
      total: order.total_price,
    });
    if (!template && !body) return;

    const idempotencyKey = `order-status:${order.id}:${input.status}`;
    await tx.whatsapp_messages.upsert({
      where: { idempotency_key: idempotencyKey },
      update: {},
      create: {
        thread_id: thread?.id ?? null,
        customer_id: order.customer_id,
        phone: order.customers.phone,
        message: template ? `قالب WhatsApp: ${template.name}` : body!,
        ...(template ? { message_type: 'template' as const } : {}),
        sender: 'system',
        direction: 'outbound',
        status: 'queued',
        idempotency_key: idempotencyKey,
        metadata: template
          ? {
              kind: 'order_status',
              order_id: order.id,
              status: input.status,
              template: { name: template.name, language: template.language, components: [] },
            }
          : { kind: 'order_status', order_id: order.id, status: input.status },
      },
    });
  } catch {
    // The status transition is the business fact; the message is a side effect.
    console.warn('[customer-messages] could not queue status update.');
  }
}

/** Automation settings (006) are optional; default enabled when absent. */
async function statusNotificationsEnabled(tx: Prisma.TransactionClient): Promise<boolean> {
  try {
    const settings = await tx.whatsapp_automation_settings.findFirst({
      select: { order_status_notifications_enabled: true },
    });
    return settings?.order_status_notifications_enabled !== false;
  } catch {
    return true;
  }
}

/** Returns an env-approved mapped template only when status mapping is usable. */
async function resolveStatusTemplate(
  tx: Prisma.TransactionClient,
  status: string,
): Promise<{ name: string; language: string } | null> {
  const key = orderStatusMappingKey(status);
  if (!key) return null;
  try {
    const mapping = await tx.whatsapp_status_template_map.findUnique({
      where: { status_key: key },
      include: {
        templates: { select: { name: true, language: true, status: true } },
      },
    });
    const template = mapping?.templates;
    if (!template) return null;
    if (normalizeTemplateStatus(template.status) !== 'Approved') return null;
    const approved = approvedTemplatesFromEnv().some(
      (item) => item.name === template.name && item.language === template.language,
    );
    if (!approved) return null;
    return { name: template.name, language: template.language };
  } catch {
    return null;
  }
}

export async function queueCustomerEventMessage(
  tx: Prisma.TransactionClient,
  input: { orderId: number; event: string; idempotencyKey: string; message: string },
): Promise<void> {
  try {
    const order = await tx.orders.findUnique({
      where: { id: input.orderId },
      select: {
        id: true,
        customer_id: true,
        customers: { select: { phone: true } },
      },
    });
    if (!order?.customers?.phone) return;
    const thread = await tx.whatsapp_threads.findFirst({
      where: { customer_id: order.customer_id },
      orderBy: { last_message_at: 'desc' },
      select: { id: true },
    });

    await tx.whatsapp_messages.upsert({
      where: { idempotency_key: input.idempotencyKey },
      update: {},
      create: {
        thread_id: thread?.id ?? null,
        customer_id: order.customer_id,
        phone: order.customers.phone,
        message: input.message,
        sender: 'system',
        direction: 'outbound',
        status: 'queued',
        idempotency_key: input.idempotencyKey,
        metadata: { kind: input.event, order_id: order.id },
      },
    });
  } catch {
    console.warn('[customer-messages] could not queue order event.');
  }
}

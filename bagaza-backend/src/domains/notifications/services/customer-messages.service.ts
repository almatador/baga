import type { Prisma } from '@prisma/client';
import { money, moneyToString } from '../../../core/utils/money.js';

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
    const order = await tx.orders.findUnique({
      where: { id: input.orderId },
      select: {
        id: true,
        order_number: true,
        total_price: true,
        customers: { select: { phone: true } },
      },
    });
    if (!order?.customers?.phone) return;

    const body = buildCustomerStatusMessage(input.status, {
      id: order.id,
      orderNumber: order.order_number,
      total: order.total_price,
    });
    if (!body) return;

    await tx.whatsapp_messages.create({
      data: {
        phone: order.customers.phone,
        message: body,
        sender: 'bot',
        status: 'pending',
        metadata: {
          kind: 'order_status',
          order_id: order.id,
          status: input.status,
        },
      },
    });
  } catch (error) {
    // The status transition is the business fact; the message is a side effect.
    console.warn('[customer-messages] could not queue status update:', error);
  }
}

import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../../core/database/index.js';
import { sendOk } from '../../../core/http/route-utils.js';
import { fileStamp, toCsv } from '../../../core/utils/csv.js';
import { money, moneyToString } from '../../../core/utils/money.js';
import { collectWorkspace } from '../services/workspace.service.js';

const workspaceQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  days: z.coerce.number().int().min(1).max(366).optional(),
});

export async function registerAnalyticsRoutes(app: FastifyInstance) {
  app.get('/summary', async (_request, reply) => {
    const [
      products,
      customers,
      orders,
      reservations,
      unpaidInvoices,
      inventory,
      variants,
      pendingOrders,
      revenue,
      supplierPending,
    ] = await prisma.$transaction([
      prisma.products.count(),
      prisma.customers.count(),
      prisma.orders.count(),
      prisma.reservations.count(),
      prisma.invoices.count({ where: { status: { not: 'paid' } } }),
      prisma.products.aggregate({ _sum: { quantity: true } }),
      prisma.product_variants.aggregate({
        _sum: { stock_qty: true, reserved_qty: true },
      }),
      prisma.orders.count({
        where: { status: { in: ['awaiting_supplier', 'awaiting_admin'] } },
      }),
      prisma.orders.aggregate({
        where: { status: { notIn: ['cancelled', 'returned'] } },
        _sum: { total_price: true },
      }),
      prisma.orders.count({ where: { supplier_status: 'pending' } }),
    ]);

    const totalStock = variants._sum.stock_qty ?? 0;
    const totalReserved = variants._sum.reserved_qty ?? 0;

    return sendOk(reply, {
      // legacy keys — kept so existing dashboards do not break
      products,
      customers,
      orders,
      reservations,
      unpaidInvoices,
      totalInventoryQuantity: inventory._sum.quantity ?? 0,

      // new commerce numbers
      variantsInStock: totalStock,
      variantsReserved: totalReserved,
      variantsAvailable: totalStock - totalReserved,
      pendingOrders,
      supplierPending,
      grossOrderValue: moneyToString(money(revenue._sum.total_price ?? 0)),
    });
  });

  /**
   * Business-intelligence workspace: real aggregates for a date range plus the
   * same-length previous period. Metrics with no data source stay null instead
   * of being estimated (currently conversion).
   */
  app.get('/workspace', async (request, reply) => {
    const query = workspaceQuerySchema.parse(request.query);
    return sendOk(reply, await collectWorkspace(query));
  });

  app.get('/workspace/export.csv', async (request, reply) => {
    const query = workspaceQuerySchema.parse(request.query);
    const report = await collectWorkspace(query);
    const current = report.current;

    const summary = toCsv(
      ['المؤشر', 'القيمة'],
      [
        ['من', report.range.from],
        ['إلى', report.range.to],
        ['الطلبات', current.orders],
        ['الطلبات النشطة', current.activeOrders],
        ['الطلبات المسلّمة', current.deliveredOrders],
        ['الملغية', current.cancelledOrders],
        ['المرتجعة', current.returnedOrders],
        ['قيمة الطلبات (إيراد)', current.revenue],
        ['تكلفة البضاعة', current.cost],
        ['المصروفات', current.expenses],
        ['الربح الإجمالي', current.grossProfit],
        ['صافي الربح التقديري', current.netProfit],
        ['متوسط قيمة الطلب', current.aov],
        ['معدل الإلغاء %', current.cancellationRate],
        ['معدل المرتجع %', current.returnRate],
        ['نجاح التوصيل %', current.deliverySuccessRate ?? 'غير متاح'],
        ['التحصيل عند التسليم', current.collectedOnDelivery],
        ['معدل دوران المخزون التقديري', current.inventory.turnoverEstimate ?? 'غير متاح'],
      ],
    );

    const products = toCsv(
      ['المنتج', 'الكود', 'اللون', 'المقاس', 'الكمية', 'الإيراد', 'التكلفة', 'الهامش', 'هامش %'],
      current.topProducts.map((row) => [
        row.name,
        row.code ?? '',
        row.color,
        row.size,
        row.quantity,
        row.revenue,
        row.cost,
        row.margin,
        row.margin_pct ?? '',
      ]),
      { bom: false },
    );

    const suppliers = toCsv(
      ['المورد', 'عدد أوامر الشراء', 'إجمالي التكلفة', 'المدفوع', 'المتبقي'],
      current.supplierPerformance.map((row) => [row.name, row.orders, row.total_cost, row.paid, row.remaining]),
      { bom: false },
    );

    const agents = toCsv(
      ['المندوب', 'طلبات تم تسليمها', 'طلبات فاشلة', 'المبلغ المحصل'],
      current.deliveryAgentPerformance.map((row) => [row.name, row.delivered, row.failed, row.collected]),
      { bom: false },
    );

    const channels = toCsv(
      ['القناة/الجروب', 'عدد الطلبات', 'قيمة الطلبات'],
      current.whatsappGroups.map((row) => [row.name, row.orders, row.revenue]),
      { bom: false },
    );

    return sendCsv(
      reply,
      `bagaza-analytics-${fileStamp()}.csv`,
      `${summary}\n\nالمنتجات\n${products}\n\nأداء الموردين\n${suppliers}\n\nأداء المناديب\n${agents}\n\nأداء قنوات واتساب\n${channels}`,
    );
  });
}

function sendCsv(reply: FastifyReply, filename: string, csv: string) {
  return reply
    .header('content-type', 'text/csv; charset=utf-8')
    .header('content-disposition', `attachment; filename="${filename}"`)
    .send(csv);
}

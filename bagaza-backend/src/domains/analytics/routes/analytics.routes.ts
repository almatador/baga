import type { FastifyInstance } from 'fastify';
import { prisma } from '../../../core/database/index.js';
import { sendOk } from '../../../core/http/route-utils.js';
import { money, moneyToString } from '../../../core/utils/money.js';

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
}

import type { FastifyInstance } from 'fastify';
import { prisma } from '../../../core/database/index.js';
import { sendOk } from '../../../core/http/route-utils.js';

export async function registerAnalyticsRoutes(app: FastifyInstance) {
  app.get('/summary', async (_request, reply) => {
    const [
      products,
      customers,
      orders,
      reservations,
      unpaidInvoices,
      inventory,
    ] = await prisma.$transaction([
      prisma.products.count(),
      prisma.customers.count(),
      prisma.orders.count(),
      prisma.reservations.count(),
      prisma.invoices.count({ where: { status: { not: 'paid' } } }),
      prisma.products.aggregate({ _sum: { quantity: true } }),
    ]);

    return sendOk(reply, {
      products,
      customers,
      orders,
      reservations,
      unpaidInvoices,
      totalInventoryQuantity: inventory._sum.quantity ?? 0,
    });
  });
}

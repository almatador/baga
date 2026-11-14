import type { FastifyInstance } from 'fastify';
import { prisma } from '../../../core/database/index.js';
import { sendOk } from '../../../core/http/route-utils.js';
import { moneyToString, money, ZERO } from '../../../core/utils/money.js';

const ACTIVE_STATUSES = [
  'awaiting_supplier',
  'awaiting_admin',
  'confirmed',
  'preparing',
  'ready',
  'out_for_delivery',
] as const;

/** One request that powers the whole operations center landing page. */
export async function registerDashboardRoutes(app: FastifyInstance) {
  app.get('/summary', async (_request, reply) => {
    const today = startOfToday();
    const lowStockThreshold = 3;

    const [
      ordersToday,
      revenueToday,
      byStatus,
      pendingApproval,
      awaitingSupplier,
      activeDeliveries,
      lowStock,
      newCustomersToday,
      agentBalances,
      receivables,
    ] = await Promise.all([
      prisma.orders.count({ where: { created_at: { gte: today } } }),
      prisma.orders.aggregate({
        where: {
          created_at: { gte: today },
          status: { notIn: ['cancelled', 'returned'] },
        },
        _sum: { total_price: true },
      }),
      prisma.orders.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.orders.count({ where: { status: 'awaiting_admin' } }),
      prisma.orders.count({ where: { status: 'awaiting_supplier' } }),
      prisma.deliveries.count({
        where: { status: { in: ['assigned', 'picked_up', 'out_for_delivery'] } },
      }),
      prisma.$queryRaw<Array<{ id: number; sku: string; color: string; available: number }>>`
        SELECT v.id, v.sku, v.color, (v.stock_qty - v.reserved_qty) AS available
        FROM product_variants v
        WHERE v.is_active = 1 AND (v.stock_qty - v.reserved_qty) <= ${lowStockThreshold}
        ORDER BY available ASC
        LIMIT 20
      `,
      prisma.customers.count({ where: { created_at: { gte: today } } }),
      prisma.ledger_entries.groupBy({
        by: ['account'],
        where: { account: { startsWith: 'agent_cash:' } },
        _sum: { debit: true, credit: true },
      }),
      prisma.ledger_entries.groupBy({
        by: ['account'],
        where: { account: { startsWith: 'receivable:customer:' } },
        _sum: { debit: true, credit: true },
      }),
    ]);

    const agentCash = agentBalances
      .map((row) => money(row._sum.debit ?? 0).minus(money(row._sum.credit ?? 0)))
      .reduce((acc, value) => acc.plus(value), ZERO);

    const outstanding = receivables
      .map((row) => money(row._sum.debit ?? 0).minus(money(row._sum.credit ?? 0)))
      .reduce((acc, value) => acc.plus(value), ZERO);

    const statusCounts: Record<string, number> = {};
    for (const row of byStatus) {
      statusCounts[row.status ?? 'unknown'] = row._count._all;
    }

    return sendOk(reply, {
      today: {
        orders: ordersToday,
        revenue: moneyToString(money(revenueToday._sum.total_price ?? 0)),
        newCustomers: newCustomersToday,
      },
      pipeline: {
        awaitingAdmin: pendingApproval,
        awaitingSupplier,
        activeDeliveries,
        totalActive: ACTIVE_STATUSES.reduce(
          (sum, status) => sum + (statusCounts[status] ?? 0),
          0,
        ),
      },
      money: {
        agentCash: moneyToString(agentCash),
        customerReceivables: moneyToString(outstanding),
      },
      byStatus: statusCounts,
      lowStock,
    });
  });

  app.get('/health', async (_request, reply) => {
    const [lastOrder, lastEvent] = await prisma.$transaction([
      prisma.orders.findFirst({ orderBy: { created_at: 'desc' }, select: { created_at: true } }),
      prisma.whatsapp_events.findFirst({ orderBy: { created_at: 'desc' }, select: { created_at: true } }),
    ]);

    return sendOk(reply, {
      lastOrderAt: lastOrder?.created_at?.toISOString() ?? null,
      lastWhatsappEventAt: lastEvent?.created_at?.toISOString() ?? null,
    });
  });
}

function startOfToday(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

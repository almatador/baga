import type { FastifyInstance } from 'fastify';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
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

  /**
   * Daily order/revenue series for the operations dashboard.
   * Missing days are filled with zeroes so the chart never invents a slope.
   */
  app.get('/trend', async (request, reply) => {
    const query = z
      .object({ days: z.coerce.number().int().min(1).max(90).default(14) })
      .parse(request.query);

    const from = startOfDay(addDays(new Date(), -(query.days - 1)));

    const rows = await prisma.$queryRaw<
      Array<{ day: string; orders: bigint | number; revenue: Prisma.Decimal | number; delivered: bigint | number }>
    >(Prisma.sql`
      SELECT
        DATE_FORMAT(created_at, '%Y-%m-%d') AS day,
        COUNT(*) AS orders,
        COALESCE(SUM(CASE WHEN status NOT IN ('cancelled', 'returned') THEN total_price ELSE 0 END), 0) AS revenue,
        COALESCE(SUM(CASE WHEN status = 'delivered' THEN 1 ELSE 0 END), 0) AS delivered
      FROM orders
      WHERE created_at >= ${from}
      GROUP BY DATE_FORMAT(created_at, '%Y-%m-%d')
      ORDER BY day ASC
    `);

    const byDay = new Map(rows.map((row) => [String(row.day), row]));
    const points = Array.from({ length: query.days }, (_, index) => {
      const date = addDays(from, index);
      const key = localDateKey(date);
      const row = byDay.get(key);
      return {
        date: key,
        orders: Number(row?.orders ?? 0),
        revenue: moneyToString(money(row?.revenue ?? 0)),
        delivered: Number(row?.delivered ?? 0),
      };
    });

    return sendOk(reply, {
      days: query.days,
      totalOrders: points.reduce((sum, point) => sum + point.orders, 0),
      totalRevenue: moneyToString(
        points.reduce((sum, point) => sum.plus(money(point.revenue)), ZERO),
      ),
      points,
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
  return startOfDay(new Date());
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function localDateKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

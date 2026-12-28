import { Prisma } from '@prisma/client';
import { prisma } from '../../../core/database/index.js';
import { money, moneyToString, ZERO, type Money } from '../../../core/utils/money.js';

const DAY_MS = 86_400_000;

export type WorkspacePeriod = {
  from: Date;
  to: Date;
  days: number;
  previousFrom: Date;
  previousTo: Date;
};

/**
 * Resolves the requested reporting window and the immediately preceding window
 * of the same length. Dates are local-day based, matching /dashboard/trend.
 */
export function resolveWorkspacePeriod(
  input: { from?: Date; to?: Date; days?: number },
  now = new Date(),
): WorkspacePeriod {
  const days = Math.min(Math.max(input.days ?? 30, 1), 366);
  const to = input.to ? endOfDay(input.to) : endOfDay(now);
  const from = input.from
    ? startOfDay(input.from)
    : startOfDay(new Date(to.getTime() - (days - 1) * DAY_MS));
  if (from.getTime() > to.getTime()) {
    throw new RangeError('from must be before or equal to to');
  }
  const span = to.getTime() - from.getTime() + 1;
  const previousTo = new Date(from.getTime() - 1);
  const previousFrom = new Date(previousTo.getTime() - span + 1);
  const effectiveDays = Math.max(1, Math.ceil(span / DAY_MS));
  return { from, to, days: effectiveDays, previousFrom, previousTo };
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function endOfDay(date: Date): Date {
  const next = startOfDay(date);
  next.setDate(next.getDate() + 1);
  return new Date(next.getTime() - 1);
}

type RawPeriod = Awaited<ReturnType<typeof collectRawPeriod>>;

async function collectRawPeriod(from: Date, to: Date) {
  const range = { gte: from, lte: to };
  const validOrder = { notIn: ['cancelled', 'returned'] };

  return prisma.$transaction(
    async (tx) => {
      const orderTotals = await tx.orders.aggregate({
        where: { created_at: range, status: validOrder },
        _sum: { total_price: true, cost_total: true },
      });
      const ordersByStatus = await tx.orders.groupBy({
        by: ['status'],
        where: { created_at: range },
        _count: { _all: true },
      });
      const orderCount = await tx.orders.count({ where: { created_at: range } });
      const deliveriesByStatus = await tx.deliveries.groupBy({
        by: ['status'],
        where: { assigned_at: range },
        _count: { _all: true },
      });
      const deliveryAgentRows = await tx.deliveries.groupBy({
        by: ['agent_id', 'status'],
        where: { assigned_at: range },
        _count: { _all: true },
        _sum: { collected_amount: true },
      });
      const deliveryAgentIds = [...new Set(deliveryAgentRows.map((row) => row.agent_id))];
      const deliveryAgents = deliveryAgentIds.length
        ? await tx.delivery_agents.findMany({
            where: { user_id: { in: deliveryAgentIds } },
            select: { user_id: true, users: { select: { username: true } } },
          })
        : [];
      const expenses = await tx.expenses.aggregate({
        where: { created_at: range },
        _sum: { amount: true },
        _count: { _all: true },
      });
      const returns = await tx.order_returns.aggregate({
        where: { created_at: range },
        _sum: { refund_amount: true },
        _count: { _all: true },
      });
      const intentsByStatus = await tx.payment_intents.groupBy({
        by: ['status'],
        where: { created_at: range },
        _count: { _all: true },
        _sum: { amount: true },
      });
      const newCustomers = await tx.customers.count({ where: { created_at: range } });
      const supplierOrders = await tx.supplier_orders.findMany({
        where: { created_at: range },
        select: {
          supplier_id: true,
          total_cost: true,
          paid_amount: true,
          remaining_amount: true,
          status: true,
          suppliers: { select: { name: true } },
        },
      });
      const confirmationsByResponse = await tx.supplier_confirmations.groupBy({
        by: ['response'],
        where: { requested_at: range },
        _count: { _all: true },
      });
      const orderItems = await tx.order_items.findMany({
        where: {
          orders: { created_at: range, status: validOrder },
        },
        select: {
          variant_id: true,
          quantity: true,
          unit_price: true,
          unit_cost: true,
          product_variants: {
            select: {
              color: true,
              size: true,
              products: { select: { name: true, code: true } },
            },
          },
        },
        take: 20_000,
      });
      const variants = await tx.product_variants.findMany({
        select: { stock_qty: true, buy_price: true, is_active: true },
      });
      const groupOrders = await tx.orders.groupBy({
        by: ['group_id'],
        where: { created_at: range, group_id: { not: null }, status: validOrder },
        _count: { _all: true },
        _sum: { total_price: true },
      });
      const groupIds = groupOrders
        .map((row) => row.group_id)
        .filter((id): id is number => id !== null);
      const groups = groupIds.length
        ? await tx.whatsapp_groups.findMany({
            where: { id: { in: groupIds } },
            select: { id: true, group_name: true, group_jid: true },
          })
        : [];
      const deliveredCollected = await tx.deliveries.aggregate({
        where: { assigned_at: range, status: 'delivered' },
        _sum: { collected_amount: true },
      });
      const settlements = await tx.cash_settlements.aggregate({
        where: { settled_at: range },
        _sum: { amount: true },
        _count: { _all: true },
      });
      const invoices = await tx.invoices.aggregate({
        where: { issued_at: range },
        _sum: { total_amount: true, paid_amount: true },
        _count: { _all: true },
      });
      // Real conversation-to-order conversion: customers who wrote to us in the
      // period and customers who created a valid order in the same period.
      const whatsappContacts = await tx.conversation_messages.groupBy({
        by: ['customer_id'],
        where: { created_at: range, direction: 'incoming' },
        _count: { _all: true },
      });
      const orderCustomers = await tx.orders.groupBy({
        by: ['customer_id'],
        where: { created_at: range, status: validOrder },
        _count: { _all: true },
      });

      return {
        orderTotals,
        ordersByStatus,
        orderCount,
        deliveriesByStatus,
        deliveryAgentRows,
        deliveryAgents,
        expenses,
        returns,
        intentsByStatus,
        newCustomers,
        supplierOrders,
        confirmationsByResponse,
        orderItems,
        variants,
        groupOrders,
        groups,
        deliveredCollected,
        settlements,
        invoices,
        whatsappContacts,
        orderCustomers,
      };
    },
    { timeout: 20_000, maxWait: 10_000 },
  );
}

type OrderItemWithVariant = {
  variant_id: number;
  quantity: number;
  unit_price: Prisma.Decimal;
  unit_cost: Prisma.Decimal;
  product_variants: {
    color: string;
    size: string;
    products: { name: string; code: string | null } | null;
  } | null;
};

function countMap<T extends { _count?: { _all: number } }>(
  rows: T[],
  key: keyof T,
): Record<string, number> {
  const map: Record<string, number> = {};
  for (const row of rows) {
    map[String(row[key] ?? 'unknown')] = row._count?._all ?? 0;
  }
  return map;
}

/**
 * Deterministic conversion metric from real rows only: how many customers who
 * sent an incoming WhatsApp message in the period also placed a valid order in
 * that same period. Returns `rate: null` when nobody contacted us, instead of
 * inventing a percentage.
 */
export function conversionMetrics(
  whatsappContacts: Array<{ customer_id: number }>,
  orderCustomers: Array<{ customer_id: number }>,
) {
  const whatsappCustomerIds = new Set(whatsappContacts.map((row) => row.customer_id));
  const orderCustomerIds = new Set(orderCustomers.map((row) => row.customer_id));
  let convertedCustomers = 0;
  for (const customerId of whatsappCustomerIds) {
    if (orderCustomerIds.has(customerId)) convertedCustomers += 1;
  }
  return {
    whatsappContacts: whatsappCustomerIds.size,
    orderCustomers: orderCustomerIds.size,
    convertedCustomers,
    rate:
      whatsappCustomerIds.size > 0
        ? Number(((convertedCustomers / whatsappCustomerIds.size) * 100).toFixed(1))
        : null,
  };
}

export function deliveryAgentMetrics(
  rows: Array<{ agent_id: bigint; status: string; _count: { _all: number }; _sum: { collected_amount: Prisma.Decimal | null } }>,
  agents: Array<{ user_id: bigint; users: { username: string } }>,
) {
  const names = new Map(agents.map((agent) => [agent.user_id.toString(), agent.users.username]));
  const metrics = new Map<string, { agent_id: string; name: string; delivered: number; failed: number; collected: Money }>();
  for (const row of rows) {
    const id = row.agent_id.toString();
    const current = metrics.get(id) ?? {
      agent_id: id,
      name: names.get(id) ?? `مندوب ${id}`,
      delivered: 0,
      failed: 0,
      collected: ZERO,
    };
    if (row.status === 'delivered') current.delivered += row._count._all;
    if (row.status === 'failed') current.failed += row._count._all;
    current.collected = current.collected.plus(money(row._sum.collected_amount ?? 0));
    metrics.set(id, current);
  }
  return [...metrics.values()]
    .map((row) => ({
      agent_id: row.agent_id,
      name: row.name,
      delivered: row.delivered,
      failed: row.failed,
      collected: moneyToString(row.collected),
    }))
    .sort((a, b) => b.delivered - a.delivered);
}

function metricPeriod(raw: RawPeriod) {
  const status = countMap(raw.ordersByStatus, 'status');
  const deliveryStatus = countMap(raw.deliveriesByStatus, 'status');
  const intents = raw.intentsByStatus.map((row) => ({
    status: row.status,
    count: row._count?._all ?? 0,
    amount: moneyToString(money(row._sum?.amount ?? 0)),
  }));
  const intentTotals = intents.reduce((acc, row) => acc.plus(money(row.amount)), ZERO);

  const revenue: Money = money(raw.orderTotals._sum?.total_price ?? 0);
  const cost: Money = money(raw.orderTotals._sum?.cost_total ?? 0);
  const expenseTotal: Money = money(raw.expenses._sum?.amount ?? 0);
  const grossProfit = revenue.minus(cost);
  const netProfit = grossProfit.minus(expenseTotal);
  const activeOrders =
    raw.orderCount -
    (status.cancelled ?? 0) -
    (status.returned ?? 0);
  const aov = activeOrders > 0 ? revenue.div(activeOrders) : ZERO;

  const products = new Map<
    number,
    {
      variant_id: number;
      name: string;
      code: string | null;
      color: string;
      size: string;
      quantity: number;
      revenue: Money;
      cost: Money;
    }
  >();
  for (const item of raw.orderItems as OrderItemWithVariant[]) {
    const variant = item.product_variants;
    const product = variant?.products;
    const key = item.variant_id;
    const row =
      products.get(key) ??
      {
        variant_id: key,
        name: product?.name ?? 'منتج محذوف',
        code: product?.code ?? null,
        color: variant?.color ?? '',
        size: variant?.size ?? '',
        quantity: 0,
        revenue: ZERO,
        cost: ZERO,
      };
    row.quantity += item.quantity;
    row.revenue = row.revenue.plus(money(item.unit_price).mul(item.quantity));
    row.cost = row.cost.plus(money(item.unit_cost).mul(item.quantity));
    products.set(key, row);
  }

  const topProducts = [...products.values()]
    .map((row) => {
      const margin = row.revenue.minus(row.cost);
      return {
        variant_id: row.variant_id,
        name: row.name,
        code: row.code,
        color: row.color,
        size: row.size,
        quantity: row.quantity,
        revenue: moneyToString(row.revenue),
        cost: moneyToString(row.cost),
        margin: moneyToString(margin),
        margin_pct:
          row.revenue.isZero()
            ? null
            : Number(margin.div(row.revenue).mul(100).toFixed(1)),
      };
    })
    .sort((left, right) => money(right.revenue).comparedTo(money(left.revenue)))
    .slice(0, 8);

  const supplierMap = new Map<
    string,
    {
      supplier_id: string;
      name: string;
      orders: number;
      total_cost: Money;
      paid: Money;
      remaining: Money;
    }
  >();
  for (const row of raw.supplierOrders) {
    const key = row.supplier_id.toString();
    const entry =
      supplierMap.get(key) ??
      {
        supplier_id: key,
        name: row.suppliers?.name ?? `مورد ${key}`,
        orders: 0,
        total_cost: ZERO,
        paid: ZERO,
        remaining: ZERO,
      };
    entry.orders += 1;
    entry.total_cost = entry.total_cost.plus(money(row.total_cost));
    entry.paid = entry.paid.plus(money(row.paid_amount));
    entry.remaining = entry.remaining.plus(money(row.remaining_amount));
    supplierMap.set(key, entry);
  }
  const supplierPerformance = [...supplierMap.values()]
    .map((row) => ({
      supplier_id: row.supplier_id,
      name: row.name,
      orders: row.orders,
      total_cost: moneyToString(row.total_cost),
      paid: moneyToString(row.paid),
      remaining: moneyToString(row.remaining),
    }))
    .sort((left, right) => money(right.total_cost).comparedTo(money(left.total_cost)))
    .slice(0, 8);

  const groupMap = new Map(
    raw.groups.map((group) => [
      group.id,
      { name: group.group_name ?? group.group_jid, jid: group.group_jid },
    ]),
  );
  const groupPerformance = raw.groupOrders
    .map((row) => ({
      group_id: String(row.group_id),
      name: groupMap.get(row.group_id as number)?.name ?? `جروب ${row.group_id}`,
      orders: row._count?._all ?? 0,
      revenue: moneyToString(money(row._sum?.total_price ?? 0)),
    }))
    .sort((left, right) => money(right.revenue).comparedTo(money(left.revenue)))
    .slice(0, 8);

  const inventoryValue = raw.variants.reduce((sum, variant) => {
    if (!variant.is_active) return sum;
    return sum.plus(money(variant.buy_price ?? 0).mul(variant.stock_qty));
  }, ZERO);
  const inventoryUnits = raw.variants.reduce(
    (sum, variant) => sum + (variant.is_active ? variant.stock_qty : 0),
    0,
  );

  const delivered = deliveryStatus.delivered ?? 0;
  const failed = deliveryStatus.failed ?? 0;
  const finishedDeliveries = delivered + failed;
  const totalOrders = raw.orderCount;
  const cancelled = status.cancelled ?? 0;
  const returned = status.returned ?? 0;
  const deliveredOrders = status.delivered ?? 0;

  const confirmationStatus = countMap(raw.confirmationsByResponse, 'response') as Record<
    string,
    number
  >;
  const confirmations = raw.confirmationsByResponse.map((row) => ({
    response: row.response ?? 'pending',
    count: row._count._all,
  }));

  const deliveryAgentPerformance = deliveryAgentMetrics(raw.deliveryAgentRows, raw.deliveryAgents);

  const conversion = conversionMetrics(raw.whatsappContacts, raw.orderCustomers);

  return {
    orders: totalOrders,
    activeOrders: Math.max(0, activeOrders),
    deliveredOrders,
    cancelledOrders: cancelled,
    returnedOrders: returned,
    revenue: moneyToString(revenue),
    cost: moneyToString(cost),
    grossProfit: moneyToString(grossProfit),
    expenses: moneyToString(expenseTotal),
    netProfit: moneyToString(netProfit),
    expensesCount: raw.expenses._count._all,
    aov: moneyToString(aov),
    cancellationRate: totalOrders > 0 ? Number(((cancelled / totalOrders) * 100).toFixed(1)) : 0,
    returnRate:
      deliveredOrders + returned > 0
        ? Number(((returned / (deliveredOrders + returned)) * 100).toFixed(1))
        : 0,
    deliveries: deliveryStatus,
    deliveryAgentPerformance,
    deliverySuccessRate:
      finishedDeliveries > 0 ? Number(((delivered / finishedDeliveries) * 100).toFixed(1)) : null,
    deliveryFinished: finishedDeliveries,
    collectedOnDelivery: moneyToString(money(raw.deliveredCollected._sum.collected_amount ?? 0)),
    settlements: {
      count: raw.settlements._count._all,
      amount: moneyToString(money(raw.settlements._sum.amount ?? 0)),
    },
    invoices: {
      count: raw.invoices._count._all,
      total: moneyToString(money(raw.invoices._sum.total_amount ?? 0)),
      paid: moneyToString(money(raw.invoices._sum.paid_amount ?? 0)),
    },
    paymentIntents: {
      count: raw.intentsByStatus.reduce((sum, row) => sum + row._count._all, 0),
      total: moneyToString(intentTotals),
      byStatus: intents,
    },
    returns: {
      count: raw.returns._count._all,
      refunded: moneyToString(money(raw.returns._sum.refund_amount ?? 0)),
    },
    newCustomers: raw.newCustomers,
    supplierOrders: raw.supplierOrders.length,
    supplierPerformance,
    supplierConfirmations: {
      byStatus: confirmationStatus,
      rows: confirmations,
    },
    topProducts,
    whatsappGroups: groupPerformance,
    inventory: {
      units: inventoryUnits,
      value: moneyToString(inventoryValue),
      turnoverEstimate:
        inventoryValue.isZero()
          ? null
          : Number(cost.div(inventoryValue).toFixed(2)),
    },
    conversion,
  };
}

function delta(current: string | number | null, previous: string | number | null) {
  if (current === null || previous === null) return null;
  const left = Number(current);
  const right = Number(previous);
  if (!Number.isFinite(left) || !Number.isFinite(right) || right === 0) return null;
  return Number((((left - right) / Math.abs(right)) * 100).toFixed(1));
}

export async function collectWorkspace(input: { from?: Date; to?: Date; days?: number }) {
  const period = resolveWorkspacePeriod(input);
  const currentRaw = await collectRawPeriod(period.from, period.to);
  const previousRaw = await collectRawPeriod(period.previousFrom, period.previousTo);

  const current = metricPeriod(currentRaw);
  const previous = metricPeriod(previousRaw);

  return {
    range: {
      from: period.from.toISOString(),
      to: period.to.toISOString(),
      days: period.days,
      previousFrom: period.previousFrom.toISOString(),
      previousTo: period.previousTo.toISOString(),
    },
    current,
    previous,
    deltas: {
      revenue: delta(current.revenue, previous.revenue),
      orders: delta(current.orders, previous.orders),
      netProfit: delta(current.netProfit, previous.netProfit),
      aov: delta(current.aov, previous.aov),
      delivered: delta(current.deliveredOrders, previous.deliveredOrders),
      cancellationRate: delta(current.cancellationRate, previous.cancellationRate),
    },
    lastUpdated: new Date().toISOString(),
  };
}

export type WorkspaceReport = Awaited<ReturnType<typeof collectWorkspace>>;
export type WorkspaceMetricPeriod = WorkspaceReport['current'];

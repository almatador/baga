import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../../core/database/index.js';
import { pageArgs, paginationSchema, sendOk } from '../../../core/http/route-utils.js';
import { fileStamp, toCsv } from '../../../core/utils/csv.js';
import { money, moneyToString, ZERO } from '../../../core/utils/money.js';
import { agentCashBalance, accounts } from '../services/ledger.service.js';

const ledgerQuerySchema = paginationSchema.extend({
  account: z.string().trim().max(60).optional(),
  ref_type: z.string().trim().max(30).optional(),
  ref_id: z.coerce.bigint().positive().optional(),
});

const exportQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  status: z.string().trim().max(30).optional(),
  payment_status: z.string().trim().max(30).optional(),
  account: z.string().trim().max(60).optional(),
  ref_type: z.string().trim().max(30).optional(),
});

function sendCsv(reply: FastifyReply, filename: string, csv: string) {
  return reply
    .header('content-type', 'text/csv; charset=utf-8')
    .header('content-disposition', `attachment; filename="${filename}"`)
    .send(csv);
}

function dateRange(from?: Date, to?: Date) {
  if (!from && !to) return undefined;
  return { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) };
}

export async function registerFinanceRoutes(app: FastifyInstance) {
  /**
   * Balances grouped by party type.
   * `receivable:*` = customers owe us, `supplier:*` = we owe suppliers,
   * `agent_cash:*` = agents hold our cash.
   */
  app.get('/balances', async (_request, reply) => {
    const groups = await prisma.ledger_entries.groupBy({
      by: ['account'],
      _sum: { debit: true, credit: true },
    });

    const buckets: Record<'customers' | 'suppliers' | 'agents' | 'other', ReturnType<typeof money>[]> = {
      customers: [],
      suppliers: [],
      agents: [],
      other: [],
    };
    const detail: Array<{ account: string; balance: string }> = [];

    for (const group of groups) {
      const balance = money(group._sum.debit ?? 0).minus(money(group._sum.credit ?? 0));
      detail.push({ account: group.account, balance: moneyToString(balance) });

      if (group.account.startsWith('receivable:customer:')) buckets.customers.push(balance);
      else if (group.account.startsWith('supplier:')) buckets.suppliers.push(balance);
      else if (group.account.startsWith('agent_cash:')) buckets.agents.push(balance);
      else buckets.other.push(balance);
    }

    const sum = (values: ReturnType<typeof money>[]) =>
      moneyToString(values.reduce((acc, value) => acc.plus(value), ZERO));

    return sendOk(reply, {
      receivables: sum(buckets.customers),
      payables: moneyToString(
        buckets.suppliers
          .reduce((acc, value) => acc.plus(value), ZERO)
          .negated(),
      ),
      agentCash: sum(buckets.agents),
      other: sum(buckets.other),
      accounts: detail.sort((a, b) => a.account.localeCompare(b.account)),
    });
  });

  app.get('/agents/:agentId/balance', async (request, reply) => {
    const { agentId } = z.object({ agentId: z.coerce.bigint().positive() }).parse(request.params);
    const balance = await agentCashBalance(agentId);
    return sendOk(reply, { agent_id: agentId.toString(), outstanding: moneyToString(balance) });
  });

  app.get('/customers/:customerId/balance', async (request, reply) => {
    const { customerId } = z
      .object({ customerId: z.coerce.number().int().positive() })
      .parse(request.params);

    const agg = await prisma.ledger_entries.aggregate({
      where: { account: accounts.customerReceivable(customerId) },
      _sum: { debit: true, credit: true },
    });
    const balance = money(agg._sum.debit ?? 0).minus(money(agg._sum.credit ?? 0));
    return sendOk(reply, { customer_id: customerId, outstanding: moneyToString(balance) });
  });

  app.get('/export/orders.csv', async (request, reply) => {
    const query = exportQuerySchema.parse(request.query);
    const createdAt = dateRange(query.from, query.to);

    const orders = await prisma.orders.findMany({
      where: {
        ...(createdAt ? { created_at: createdAt } : {}),
        ...(query.status ? { status: query.status as never } : {}),
        ...(query.payment_status ? { payment_status: query.payment_status } : {}),
      },
      include: { customers: true, order_items: true },
      orderBy: { created_at: 'desc' },
      take: 5000,
    });

    const csv = toCsv(
      [
        'كود الطلب',
        'التاريخ',
        'العميل',
        'الموبايل',
        'الحالة',
        'حالة الدفع',
        'طريقة الدفع',
        'الكمية',
        'الإجمالي',
        'التكلفة',
        'الربح',
        'المصدر',
        'العنوان',
      ],
      orders.map((order) => {
        const total = money(order.total_price);
        const cost = money(order.cost_total);
        return [
          order.order_number ?? order.id,
          order.created_at.toISOString(),
          order.customers.name,
          order.customers.phone,
          order.status,
          order.payment_status,
          order.payment_method,
          order.quantity,
          moneyToString(total),
          moneyToString(cost),
          moneyToString(total.minus(cost)),
          order.source,
          order.address_snapshot && typeof order.address_snapshot === 'object'
            ? ((order.address_snapshot as Record<string, unknown>).address ?? '')
            : '',
        ];
      }),
    );

    return sendCsv(reply, `bagaza-orders-${fileStamp()}.csv`, csv);
  });

  app.get('/export/ledger.csv', async (request, reply) => {
    const query = exportQuerySchema.parse(request.query);
    const createdAt = dateRange(query.from, query.to);

    const entries = await prisma.ledger_entries.findMany({
      where: {
        ...(createdAt ? { created_at: createdAt } : {}),
        ...(query.account ? { account: { contains: query.account } } : {}),
        ...(query.ref_type ? { ref_type: query.ref_type } : {}),
      },
      orderBy: { id: 'desc' },
      take: 20000,
    });

    const csv = toCsv(
      ['التاريخ', 'الحساب', 'مدين', 'دائن', 'نوع المرجع', 'رقم المرجع', 'ملاحظة'],
      entries.map((entry) => [
        entry.created_at.toISOString(),
        entry.account,
        moneyToString(money(entry.debit)),
        moneyToString(money(entry.credit)),
        entry.ref_type,
        entry.ref_id?.toString() ?? '',
        entry.note ?? '',
      ]),
    );

    return sendCsv(reply, `bagaza-ledger-${fileStamp()}.csv`, csv);
  });

  app.get('/export/returns.csv', async (request, reply) => {
    const query = exportQuerySchema.parse(request.query);
    const createdAt = dateRange(query.from, query.to);

    const returns = await prisma.order_returns.findMany({
      where: createdAt ? { created_at: createdAt } : {},
      include: {
        orders: { include: { customers: true } },
      },
      orderBy: { created_at: 'desc' },
      take: 5000,
    });

    const csv = toCsv(
      [
        'تاريخ المرتجع',
        'كود الطلب',
        'العميل',
        'الموبايل',
        'السبب',
        'قيمة الاسترداد',
        'مصدر الاسترداد',
        'تم إرجاع المخزون',
      ],
      returns.map((row) => [
        row.created_at.toISOString(),
        row.orders.order_number ?? row.orders.id,
        row.orders.customers.name,
        row.orders.customers.phone,
        row.reason,
        moneyToString(money(row.refund_amount)),
        row.refund_source,
        row.restocked ? 'نعم' : 'لا',
      ]),
    );

    return sendCsv(reply, `bagaza-returns-${fileStamp()}.csv`, csv);
  });

  app.get('/ledger', async (request, reply) => {
    const query = ledgerQuerySchema.parse(request.query);
    const where = {
      ...(query.account ? { account: { contains: query.account } } : {}),
      ...(query.ref_type ? { ref_type: query.ref_type } : {}),
      ...(query.ref_id ? { ref_id: query.ref_id } : {}),
    };

    const [items, total] = await prisma.$transaction([
      prisma.ledger_entries.findMany({
        where,
        orderBy: { id: 'desc' },
        ...pageArgs(query.page, query.limit),
      }),
      prisma.ledger_entries.count({ where }),
    ]);
    return sendOk(reply, { items, total, page: query.page, limit: query.limit });
  });
}

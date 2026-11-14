import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../../core/database/index.js';
import { pageArgs, paginationSchema, sendOk } from '../../../core/http/route-utils.js';
import { money, moneyToString, ZERO } from '../../../core/utils/money.js';
import { agentCashBalance, accounts } from '../services/ledger.service.js';

const ledgerQuerySchema = paginationSchema.extend({
  account: z.string().trim().max(60).optional(),
  ref_type: z.string().trim().max(30).optional(),
  ref_id: z.coerce.bigint().positive().optional(),
});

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

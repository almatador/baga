import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { writeAudit } from '../../../core/audit/index.js';
import { prisma } from '../../../core/database/index.js';
import {
  badRequest,
  pageArgs,
  paginationSchema,
  sendOk,
} from '../../../core/http/route-utils.js';
import { parseMoneyInput } from '../../../core/utils/money.js';
import { agentCashBalance, createSettlement } from '../services/ledger.service.js';

const createSchema = z.object({
  agent_id: z.coerce.bigint().positive(),
  amount: z.union([z.string(), z.number()]),
  method: z.enum(['cash', 'bank_transfer', 'wallet']).default('cash'),
  note: z.string().trim().max(1000).optional().nullable(),
});

const querySchema = paginationSchema.extend({
  agent_id: z.coerce.bigint().positive().optional(),
});

export async function registerSettlementsRoutes(app: FastifyInstance) {
  app.get('/', async (request, reply) => {
    const query = querySchema.parse(request.query);
    const where = query.agent_id ? { agent_id: query.agent_id } : {};
    const [items, total] = await prisma.$transaction([
      prisma.cash_settlements.findMany({
        where,
        include: { delivery_agents: { include: { users: { select: { username: true } } } } },
        orderBy: { settled_at: query.sortDir },
        ...pageArgs(query.page, query.limit),
      }),
      prisma.cash_settlements.count({ where }),
    ]);
    return sendOk(reply, { items, total, page: query.page, limit: query.limit });
  });

  app.get('/outstanding', async (_request, reply) => {
    const agents = await prisma.delivery_agents.findMany({
      where: { is_active: true },
      include: { users: { select: { username: true } } },
    });

    const rows = await Promise.all(
      agents.map(async (agent) => ({
        agent_id: agent.user_id.toString(),
        username: agent.users.username,
        phone: agent.phone,
        outstanding: (await agentCashBalance(agent.user_id)).toFixed(2),
      })),
    );

    const total = rows.reduce((sum, row) => sum + Number(row.outstanding), 0);
    return sendOk(reply, { agents: rows, total: total.toFixed(2) });
  });

  app.post('/', async (request, reply) => {
    const body = createSchema.parse(request.body);
    const amount = parseMoneyInput(body.amount);
    if (!amount || amount.lte(0)) badRequest('Settlement amount must be greater than zero');

    const settlement = await createSettlement(
      {
        agentId: body.agent_id,
        amount,
        method: body.method,
        note: body.note ?? undefined,
      },
      { type: 'admin', id: request.auth?.userId ?? null },
    );

    await writeAudit(request, {
      action: 'settlement.create',
      entityType: 'cash_settlement',
      entityId: settlement.id,
      details: {
        agent_id: body.agent_id.toString(),
        amount: amount.toFixed(2),
        method: body.method,
      },
    });

    return sendOk(reply, settlement, 201);
  });
}

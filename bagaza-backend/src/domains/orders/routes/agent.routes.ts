import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../../core/database/index.js';
import { forbidden, idParamSchema, sendOk } from '../../../core/http/route-utils.js';
import {
  agentOrders,
  deliverOrder,
  failDelivery,
  markPickedUp,
  type Actor,
} from '../../orders/services/orders.service.js';

const actorOf = (request: FastifyRequest): Actor => ({
  type: 'agent',
  id: request.auth?.userId ?? null,
});

/**
 * The agent id always comes from the access token — never from the URL or body.
 * This is the whole security model of the agent portal.
 */
async function currentAgent(request: FastifyRequest) {
  const userId = request.auth?.userId;
  if (!userId) forbidden();
  const agent = await prisma.delivery_agents.findUnique({ where: { user_id: userId } });
  if (!agent || !agent.is_active) forbidden('No active delivery agent profile for this user');
  return agent;
}

const deliveredSchema = z.object({
  collected_amount: z.union([z.string(), z.number()]).optional().nullable(),
  proof_url: z.string().trim().max(500).optional().nullable(),
});

const failedSchema = z.object({
  reason: z.string().trim().min(3).max(255),
});

export async function registerAgentRoutes(app: FastifyInstance) {
  app.get('/orders', async (request, reply) => {
    const agent = await currentAgent(request);
    const query = z
      .object({
        status: z
          .enum(['assigned', 'picked_up', 'out_for_delivery', 'delivered', 'failed', 'rescheduled'])
          .optional(),
      })
      .parse(request.query);
    return sendOk(reply, await agentOrders(agent.user_id, query.status));
  });

  app.get('/summary', async (request, reply) => {
    const agent = await currentAgent(request);
    const [active, deliveredToday, failedToday, cash] = await prisma.$transaction([
      prisma.deliveries.count({
        where: { agent_id: agent.user_id, status: { in: ['assigned', 'picked_up', 'out_for_delivery'] } },
      }),
      prisma.deliveries.count({
        where: {
          agent_id: agent.user_id,
          status: 'delivered',
          delivered_at: { gte: startOfToday() },
        },
      }),
      prisma.deliveries.count({
        where: {
          agent_id: agent.user_id,
          status: 'failed',
          updated_at: { gte: startOfToday() },
        },
      }),
      prisma.ledger_entries.aggregate({
        where: { account: `agent_cash:${agent.user_id}` },
        _sum: { debit: true, credit: true },
      }),
    ]);

    return sendOk(reply, {
      agent: {
        user_id: agent.user_id.toString(),
        phone: agent.phone,
        zone: agent.zone,
      },
      activeDeliveries: active,
      deliveredToday,
      failedToday,
      cashInHand: cash._sum.debit?.minus(cash._sum.credit ?? 0).toFixed(2) ?? '0.00',
    });
  });

  app.post('/orders/:id/pickup', async (request, reply) => {
    const agent = await currentAgent(request);
    const { id } = idParamSchema.parse(request.params);
    return sendOk(reply, await markPickedUp(id, agent.user_id, actorOf(request)));
  });

  app.post('/orders/:id/delivered', async (request, reply) => {
    const agent = await currentAgent(request);
    const { id } = idParamSchema.parse(request.params);
    const body = deliveredSchema.parse(request.body ?? {});
    return sendOk(reply, await deliverOrder(id, agent.user_id, body, actorOf(request)));
  });

  app.post('/orders/:id/failed', async (request, reply) => {
    const agent = await currentAgent(request);
    const { id } = idParamSchema.parse(request.params);
    const body = failedSchema.parse(request.body);
    return sendOk(reply, await failDelivery(id, agent.user_id, body.reason, actorOf(request)));
  });
}

function startOfToday(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

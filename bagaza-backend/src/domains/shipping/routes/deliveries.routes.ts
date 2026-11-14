import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../../core/database/index.js';
import {
  badRequest,
  conflict,
  idParamSchema,
  pageArgs,
  paginationSchema,
  sendOk,
} from '../../../core/http/route-utils.js';

const deliveryQuerySchema = paginationSchema.extend({
  status: z
    .enum(['assigned', 'picked_up', 'out_for_delivery', 'delivered', 'failed', 'rescheduled'])
    .optional(),
  agent_id: z.coerce.bigint().positive().optional(),
});

const reassignSchema = z.object({
  agent_id: z.coerce.bigint().positive(),
});

export async function registerDeliveriesRoutes(app: FastifyInstance) {
  app.get('/', async (request, reply) => {
    const query = deliveryQuerySchema.parse(request.query);
    const where = {
      ...(query.status ? { status: query.status as never } : {}),
      ...(query.agent_id ? { agent_id: query.agent_id } : {}),
      ...(query.q
        ? {
            orders: {
              OR: [
                { order_number: { contains: query.q } },
                { customers: { phone: { contains: query.q } } },
                { customers: { name: { contains: query.q } } },
              ],
            },
          }
        : {}),
    };

    const [items, total] = await prisma.$transaction([
      prisma.deliveries.findMany({
        where,
        include: {
          delivery_agents: { include: { users: { select: { username: true } } } },
          orders: { include: { customers: true } },
        },
        orderBy: { assigned_at: query.sortDir },
        ...pageArgs(query.page, query.limit),
      }),
      prisma.deliveries.count({ where }),
    ]);

    return sendOk(reply, { items, total, page: query.page, limit: query.limit });
  });

  app.get('/agents', async (_request, reply) => {
    const agents = await prisma.delivery_agents.findMany({
      include: { users: { select: { username: true, status: true } } },
      orderBy: { created_at: 'desc' },
    });
    return sendOk(reply, agents);
  });

  app.get('/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const delivery = await prisma.deliveries.findUnique({
      where: { id },
      include: {
        delivery_agents: true,
        orders: {
          include: {
            customers: true,
            order_items: { include: { product_variants: { include: { products: true } } } },
          },
        },
      },
    });
    if (!delivery) badRequest('Delivery not found');
    return sendOk(reply, delivery);
  });

  app.post('/:id/reassign', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const body = reassignSchema.parse(request.body);
    const agent = await prisma.delivery_agents.findUnique({ where: { user_id: body.agent_id } });
    if (!agent || !agent.is_active) badRequest('Delivery agent not found or inactive');

    const current = await prisma.deliveries.findUnique({ where: { id } });
    if (!current) badRequest('Delivery not found');
    if (current.status === 'delivered') conflict('Delivered orders cannot be reassigned');

    const delivery = await prisma.deliveries.update({
      where: { id },
      data: { agent_id: body.agent_id, status: 'assigned', failure_reason: null },
    });
    return sendOk(reply, delivery);
  });
}

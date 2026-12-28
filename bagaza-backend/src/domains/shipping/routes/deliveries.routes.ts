import type { FastifyInstance } from 'fastify';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import { writeAudit } from '../../../core/audit/index.js';
import { prisma } from '../../../core/database/index.js';
import {
  badRequest,
  conflict,
  idParamSchema,
  notFound,
  pageArgs,
  paginationSchema,
  sendOk,
} from '../../../core/http/route-utils.js';
import {
  deliverOrder,
  failDelivery,
  markPickedUp,
  type Actor,
} from '../../orders/services/orders.service.js';

const actorOf = (request: { auth?: { userId?: bigint } }): Actor => ({
  type: 'admin',
  id: request.auth?.userId ?? null,
});


const deliveryQuerySchema = paginationSchema.extend({
  status: z
    .enum(['assigned', 'picked_up', 'out_for_delivery', 'delivered', 'failed', 'rescheduled'])
    .optional(),
  agent_id: z.coerce.bigint().positive().optional(),
});

const reassignSchema = z.object({
  agent_id: z.coerce.bigint().positive(),
});

const agentCreateSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3)
    .max(100)
    .regex(/^[A-Za-z0-9._-]+$/, 'Username may only contain letters, numbers, dot, dash and underscore'),
  password: z.string().min(10).max(200),
  phone: z.string().trim().min(8).max(20),
  zone: z.string().trim().max(100).optional().nullable(),
  daily_capacity: z.number().int().positive().max(200).optional(),
});

const agentUpdateSchema = z.object({
  phone: z.string().trim().min(8).max(20).optional(),
  zone: z.string().trim().max(100).optional().nullable(),
  daily_capacity: z.number().int().positive().max(200).optional(),
  is_active: z.boolean().optional(),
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
      include: {
        users: { select: { username: true, status: true } },
        _count: { select: { deliveries: true, settlements: true } },
      },
      orderBy: { created_at: 'desc' },
    });

    const activeCounts = await prisma.deliveries.groupBy({
      by: ['agent_id'],
      where: { status: { in: ['assigned', 'picked_up', 'out_for_delivery'] } },
      _count: { _all: true },
    });
    const activeByAgent = new Map(activeCounts.map((row) => [row.agent_id.toString(), row._count._all]));

    return sendOk(
      reply,
      agents.map((agent) => ({
        ...agent,
        activeDeliveries: activeByAgent.get(agent.user_id.toString()) ?? 0,
      })),
    );
  });

  app.post('/agents', async (request, reply) => {
    const body = agentCreateSchema.parse(request.body);
    const existing = await prisma.auth_users.findUnique({ where: { username: body.username } });
    if (existing) conflict('Username is already taken');

    const role = await prisma.auth_roles.findUnique({ where: { name: 'delivery_agent' } });
    if (!role) badRequest('The delivery_agent role is missing — run the seed script');

    const agent = await prisma.auth_users.create({
      data: {
        username: body.username,
        password_hash: await bcrypt.hash(body.password, 12),
        status: 'active',
        user_roles: { create: { role_id: role.id } },
        delivery_profile: {
          create: {
            phone: body.phone,
            zone: body.zone ?? null,
            daily_capacity: body.daily_capacity ?? 10,
          },
        },
      },
      select: {
        id: true,
        username: true,
        status: true,
        delivery_profile: true,
      },
    });

    await writeAudit(request, {
      action: 'delivery_agent.create',
      entityType: 'delivery_agent',
      entityId: agent.id,
      details: { username: agent.username, phone: body.phone, zone: body.zone ?? null },
    });

    return sendOk(reply, agent, 201);
  });

  app.patch('/agents/:agentId', async (request, reply) => {
    const { agentId } = z.object({ agentId: z.coerce.bigint().positive() }).parse(request.params);
    const body = agentUpdateSchema.parse(request.body);

    const existing = await prisma.delivery_agents.findUnique({ where: { user_id: agentId } });
    if (!existing) badRequest('Delivery agent not found');

    const profile = await prisma.delivery_agents.update({
      where: { user_id: agentId },
      data: {
        ...(body.phone !== undefined ? { phone: body.phone } : {}),
        ...(body.zone !== undefined ? { zone: body.zone } : {}),
        ...(body.daily_capacity !== undefined ? { daily_capacity: body.daily_capacity } : {}),
        ...(body.is_active !== undefined ? { is_active: body.is_active } : {}),
      },
    });

    await writeAudit(request, {
      action: 'delivery_agent.update',
      entityType: 'delivery_agent',
      entityId: agentId,
      details: body,
    });

    return sendOk(reply, profile);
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
    await writeAudit(request, {
      action: 'delivery.reassign',
      entityType: 'delivery',
      entityId: id,
      details: {
        from_agent_id: current.agent_id.toString(),
        to_agent_id: body.agent_id.toString(),
        order_id: delivery.order_id,
      },
    });
    return sendOk(reply, delivery);
  });

  /**
   * Admin-side delivery transitions use the same order service as the courier
   * portal, so stock, ledger and order status cannot drift.
   */
  app.post('/:id/pickup', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const delivery = await prisma.deliveries.findUnique({ where: { id } });
    if (!delivery) notFound('Delivery not found');
    const order = await markPickedUp(delivery.order_id, delivery.agent_id, actorOf(request));
    await writeAudit(request, {
      action: 'delivery.pickup',
      entityType: 'delivery',
      entityId: id,
      details: { order_id: delivery.order_id, agent_id: delivery.agent_id.toString() },
    });
    return sendOk(reply, order);
  });

  app.post('/:id/delivered', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const body = z
      .object({
        collected_amount: z.union([z.string(), z.number()]).optional().nullable(),
        proof_url: z.string().trim().max(500).optional().nullable(),
      })
      .parse(request.body ?? {});
    const delivery = await prisma.deliveries.findUnique({ where: { id } });
    if (!delivery) notFound('Delivery not found');
    const order = await deliverOrder(
      delivery.order_id,
      delivery.agent_id,
      { collected_amount: body.collected_amount ?? null, proof_url: body.proof_url ?? null },
      actorOf(request),
    );
    await writeAudit(request, {
      action: 'delivery.delivered',
      entityType: 'delivery',
      entityId: id,
      details: {
        order_id: delivery.order_id,
        agent_id: delivery.agent_id.toString(),
        collected_amount: body.collected_amount ?? null,
        proof_url: body.proof_url ?? null,
      },
    });
    return sendOk(reply, order);
  });

  app.post('/:id/failed', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const body = z
      .object({ reason: z.string().trim().min(3).max(255) })
      .parse(request.body);
    const delivery = await prisma.deliveries.findUnique({ where: { id } });
    if (!delivery) notFound('Delivery not found');
    const order = await failDelivery(
      delivery.order_id,
      delivery.agent_id,
      body.reason,
      actorOf(request),
    );
    await writeAudit(request, {
      action: 'delivery.failed',
      entityType: 'delivery',
      entityId: id,
      details: { order_id: delivery.order_id, agent_id: delivery.agent_id.toString(), reason: body.reason },
    });
    return sendOk(reply, order);
  });
}

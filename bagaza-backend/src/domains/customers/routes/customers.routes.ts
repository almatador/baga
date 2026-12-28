import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../../core/database/index.js';
import { idParamSchema, notFound, pageArgs, paginationSchema, sendOk } from '../../../core/http/route-utils.js';

const customerBodySchema = z.object({
  name: z.string().trim().min(1).max(100),
  phone: z.string().trim().min(5).max(20),
  source: z.string().trim().max(20).optional(),
  address: z.string().trim().max(255).optional().nullable(),
  last_interaction: z.coerce.date().optional().nullable(),
});

export async function registerCustomersRoutes(app: FastifyInstance) {
  app.get('/', async (request, reply) => {
    const query = paginationSchema.parse(request.query);
    const where = query.q
      ? { OR: [{ name: { contains: query.q } }, { phone: { contains: query.q } }] }
      : {};
    const [items, total] = await prisma.$transaction([
      prisma.customers.findMany({
        where,
        orderBy: { id: query.sortDir },
        ...pageArgs(query.page, query.limit),
      }),
      prisma.customers.count({ where }),
    ]);
    return sendOk(reply, { items, total, page: query.page, limit: query.limit });
  });

  app.get('/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const customer = await prisma.customers.findUnique({
      where: { id },
      include: {
        orders: {
          include: {
            payment_intents: { select: { id: true, provider: true, reference: true, amount: true, status: true, paid_at: true, created_at: true } },
          },
          orderBy: { created_at: 'desc' },
        },
        conversation_state: true,
      },
    });
    if (!customer) notFound('Customer not found');
    return sendOk(reply, customer);
  });

  app.post('/', async (request, reply) => {
    const data = customerBodySchema.parse(request.body);
    const customer = await prisma.customers.create({ data });
    return sendOk(reply, customer, 201);
  });

  app.patch('/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const data = customerBodySchema.partial().parse(request.body);
    const customer = await prisma.customers.update({ where: { id }, data });
    return sendOk(reply, customer);
  });

  app.delete('/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const customer = await prisma.customers.delete({ where: { id } });
    return sendOk(reply, customer);
  });
}

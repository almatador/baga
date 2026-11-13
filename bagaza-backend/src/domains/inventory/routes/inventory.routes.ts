import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../../core/database/index.js';
import { badRequest, idParamSchema, notFound, pageArgs, paginationSchema, sendOk } from '../../../core/http/route-utils.js';

const quantityBodySchema = z.object({
  quantity: z.number().int().nonnegative().optional(),
  delta: z.number().int().optional(),
}).refine((value) => value.quantity !== undefined || value.delta !== undefined, {
  message: 'quantity or delta is required',
});

export async function registerInventoryRoutes(app: FastifyInstance) {
  app.get('/', async (request, reply) => {
    const query = paginationSchema.parse(request.query);
    const where = query.q ? { name: { contains: query.q } } : {};
    const [items, total] = await prisma.$transaction([
      prisma.products.findMany({
        where,
        select: { id: true, name: true, quantity: true, updated_at: true },
        orderBy: { quantity: query.sortDir },
        ...pageArgs(query.page, query.limit),
      }),
      prisma.products.count({ where }),
    ]);
    return sendOk(reply, { items, total, page: query.page, limit: query.limit });
  });

  app.get('/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const item = await prisma.products.findUnique({
      where: { id },
      select: { id: true, name: true, quantity: true, updated_at: true },
    });
    if (!item) notFound('Inventory item not found');
    return sendOk(reply, item);
  });

  app.patch('/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const body = quantityBodySchema.parse(request.body);
    const product = await prisma.$transaction(async (tx) => {
      if (body.quantity !== undefined) {
        const updated = await tx.products.update({
          where: { id },
          data: { quantity: body.quantity, updated_at: new Date() },
          select: { id: true, name: true, quantity: true, updated_at: true },
        });
        return updated;
      }

      const delta = body.delta ?? 0;
      const update = await tx.products.updateMany({
        where: {
          id,
          ...(delta < 0 ? { quantity: { gte: Math.abs(delta) } } : {}),
        },
        data: { quantity: { increment: delta }, updated_at: new Date() },
      });

      if (update.count !== 1) {
        const exists = await tx.products.count({ where: { id } });
        if (!exists) badRequest('Product does not exist');
        badRequest('Quantity cannot be negative');
      }

      return tx.products.findUniqueOrThrow({
        where: { id },
        select: { id: true, name: true, quantity: true, updated_at: true },
      });
    });
    return sendOk(reply, product);
  });
}

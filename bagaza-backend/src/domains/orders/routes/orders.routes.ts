import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../../core/database/index.js';
import { badRequest, conflict, idParamSchema, notFound, pageArgs, paginationSchema, sendOk } from '../../../core/http/route-utils.js';

const orderCreateSchema = z.object({
  customer_id: z.number().int().positive(),
  product_id: z.number().int().positive(),
  quantity: z.number().int().positive(),
});

const orderUpdateSchema = z.object({
  status: z.enum(['pending', 'confirmed', 'cancelled', 'completed']).optional(),
});

export async function registerOrdersRoutes(app: FastifyInstance) {
  app.get('/', async (request, reply) => {
    const query = paginationSchema.parse(request.query);
    const [items, total] = await prisma.$transaction([
      prisma.orders.findMany({
        include: { customers: true, products: true, invoices: true },
        orderBy: { id: query.sortDir },
        ...pageArgs(query.page, query.limit),
      }),
      prisma.orders.count(),
    ]);
    return sendOk(reply, { items, total, page: query.page, limit: query.limit });
  });

  app.get('/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const order = await prisma.orders.findUnique({
      where: { id },
      include: { customers: true, products: true, invoices: true },
    });
    if (!order) notFound('Order not found');
    return sendOk(reply, order);
  });

  app.post('/', async (request, reply) => {
    const body = orderCreateSchema.parse(request.body);
    const order = await prisma.$transaction(async (tx) => {
      const [customer, product] = await Promise.all([
        tx.customers.findUnique({ where: { id: body.customer_id }, select: { id: true } }),
        tx.products.findUnique({
          where: { id: body.product_id },
          select: { id: true, sell_price: true, quantity: true },
        }),
      ]);
      if (!customer) badRequest('Customer does not exist');
      if (!product) badRequest('Product does not exist');
      if ((product.quantity ?? 0) < body.quantity) badRequest('Insufficient product quantity');

      const stockUpdate = await tx.products.updateMany({
        where: { id: body.product_id, quantity: { gte: body.quantity } },
        data: { quantity: { decrement: body.quantity }, updated_at: new Date() },
      });
      if (stockUpdate.count !== 1) badRequest('Insufficient product quantity');

      return tx.orders.create({
        data: {
          customer_id: body.customer_id,
          product_id: body.product_id,
          quantity: body.quantity,
          total_price: Number(product.sell_price) * body.quantity,
          status: 'pending',
        },
        include: { customers: true, products: true },
      });
    });
    return sendOk(reply, order, 201);
  });

  app.patch('/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const body = orderUpdateSchema.parse(request.body);

    const order = await prisma.$transaction(async (tx) => {
      const existing = await tx.orders.findUnique({
        where: { id },
        include: { customers: true, products: true, invoices: true },
      });

      if (!existing) notFound('Order not found');
      if (body.status === undefined) return existing;

      const currentStatus = existing.status ?? 'pending';

      if (body.status === currentStatus) return existing;

      const allowedTransitions: Record<string, string[]> = {
        pending: ['confirmed', 'cancelled'],
        confirmed: ['completed', 'cancelled'],
        cancelled: [],
        completed: [],
      };

      if (!allowedTransitions[currentStatus]?.includes(body.status)) {
        conflict(`Cannot change order status from ${currentStatus} to ${body.status}`);
      }

      const updated = await tx.orders.updateMany({
        where: { id, status: existing.status },
        data: { status: body.status },
      });

      if (updated.count !== 1) {
        conflict('Order status changed concurrently; reload and try again');
      }

      if (body.status === 'cancelled') {
        const restored = await tx.products.updateMany({
          where: { id: existing.product_id },
          data: {
            quantity: { increment: existing.quantity },
            updated_at: new Date(),
          },
        });

        if (restored.count !== 1) {
          conflict('Could not restore inventory for the cancelled order');
        }
      }

      return { ...existing, status: body.status };
    });

    return sendOk(reply, order);
  });
}

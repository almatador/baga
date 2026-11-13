import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../../../core/database/index.js';
import { badRequest, bigIdParamSchema, idParamSchema, notFound, pageArgs, paginationSchema, sendOk } from '../../../core/http/route-utils.js';

const moneySchema = z.union([z.number(), z.string()]).transform((value, context) => {
  const text = String(value);
  if (!/^\d+(\.\d{1,2})?$/.test(text)) {
    context.addIssue({ code: 'custom', message: 'Invalid money amount' });
    return z.NEVER;
  }
  return new Prisma.Decimal(text);
});

const supplierBodySchema = z.object({
  id: z.coerce.bigint().positive(),
  name: z.string().trim().min(1).max(100),
});

const supplierOrderSchema = z.object({
  supplier_id: z.coerce.bigint().positive(),
  reservation_id: z.number().int().positive(),
  product_id: z.number().int().positive(),
  quantity: z.number().int().positive().default(1),
  buy_price: moneySchema.default(new Prisma.Decimal(0)),
  total_cost: moneySchema.optional(),
  paid_amount: moneySchema.default(new Prisma.Decimal(0)),
  payment_type: z.enum(['cash', 'later']).optional().nullable(),
  due_date: z.coerce.date().optional().nullable(),
});

const supplierPaymentSchema = z.object({
  supplier_id: z.coerce.bigint().positive(),
  supplier_order_id: z.number().int().positive().optional().nullable(),
  amount: moneySchema.refine((value) => value.gt(0), 'Amount must be positive'),
  payment_method: z.enum(['vodafone_cash', 'bank_transfer', 'cash', 'other']).default('cash'),
  reference: z.string().trim().max(255).optional().nullable(),
  note: z.string().optional().nullable(),
});

export async function registerSuppliersRoutes(app: FastifyInstance) {
  app.get('/', async (request, reply) => {
    const query = paginationSchema.parse(request.query);
    const where = query.q ? { name: { contains: query.q } } : {};
    const [items, total] = await prisma.$transaction([
      prisma.suppliers.findMany({
        where,
        include: { supplier_products: true },
        orderBy: { created_at: query.sortDir },
        ...pageArgs(query.page, query.limit),
      }),
      prisma.suppliers.count({ where }),
    ]);
    return sendOk(reply, { items, total, page: query.page, limit: query.limit });
  });

  app.post('/', async (request, reply) => {
    const data = supplierBodySchema.parse(request.body);
    const supplier = await prisma.suppliers.create({ data });
    return sendOk(reply, supplier, 201);
  });

  app.get('/:id', async (request, reply) => {
    const { id } = bigIdParamSchema.parse(request.params);
    const supplier = await prisma.suppliers.findUnique({
      where: { id },
      include: { supplier_orders: true, supplier_payments: true, supplier_debts: true },
    });
    if (!supplier) notFound('Supplier not found');
    return sendOk(reply, supplier);
  });

  app.patch('/:id', async (request, reply) => {
    const { id } = bigIdParamSchema.parse(request.params);
    const data = supplierBodySchema.omit({ id: true }).partial().parse(request.body);
    const supplier = await prisma.suppliers.update({ where: { id }, data });
    return sendOk(reply, supplier);
  });

  app.post('/orders', async (request, reply) => {
    const body = supplierOrderSchema.parse(request.body);
    const totalCost = body.total_cost ?? body.buy_price.mul(body.quantity);
    if (body.paid_amount.gt(totalCost)) badRequest('Paid amount cannot exceed total cost');
    const remaining = totalCost.minus(body.paid_amount);
    const order = await prisma.supplier_orders.create({
      data: {
        ...body,
        total_cost: totalCost,
        remaining_amount: remaining,
        payment_status: remaining.equals(0) ? 'paid' : body.paid_amount.gt(0) ? 'partial' : 'pending',
      },
    });
    return sendOk(reply, order, 201);
  });

  app.post('/payments', async (request, reply) => {
    const body = supplierPaymentSchema.parse(request.body);
    const payment = await prisma.$transaction(async (tx) => {
      if (body.supplier_order_id) {
        const order = await tx.supplier_orders.findUnique({ where: { id: body.supplier_order_id } });
        if (!order) badRequest('Supplier order not found');
        if (order.supplier_id !== body.supplier_id) badRequest('Supplier payment does not match supplier order');
        if (order.status === 'cancelled') badRequest('Supplier order does not accept payments');
        const remainingAmount = new Prisma.Decimal(order.remaining_amount ?? new Prisma.Decimal(order.total_cost).minus(order.paid_amount));
        if (body.amount.gt(remainingAmount)) badRequest('Paid amount cannot exceed supplier order total');

        const update = await tx.supplier_orders.updateMany({
          where: {
            id: body.supplier_order_id,
            supplier_id: body.supplier_id,
            status: { not: 'cancelled' },
            remaining_amount: { gte: body.amount },
          },
          data: {
            paid_amount: { increment: body.amount },
            remaining_amount: { decrement: body.amount },
            payment_status: remainingAmount.equals(body.amount) ? 'paid' : 'partial',
          },
        });
        if (update.count !== 1) badRequest('Paid amount cannot exceed supplier order total');
        const created = await tx.supplier_payments.create({ data: body });
        return created;
      }
      return tx.supplier_payments.create({ data: body });
    });
    return sendOk(reply, payment, 201);
  });

  app.get('/orders/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const order = await prisma.supplier_orders.findUnique({
      where: { id },
      include: { suppliers: true, products: true, reservations: true, supplier_payments: true },
    });
    if (!order) notFound('Supplier order not found');
    return sendOk(reply, order);
  });
}

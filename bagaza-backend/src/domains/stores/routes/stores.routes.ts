import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { writeAudit } from '../../../core/audit/index.js';
import { prisma } from '../../../core/database/index.js';
import {
  badRequest,
  bigIdParamSchema,
  conflict,
  idParamSchema,
  notFound,
  pageArgs,
  paginationSchema,
  sendOk,
} from '../../../core/http/route-utils.js';

const moneySchema = z.union([z.number(), z.string()]).transform((value, context) => {
  const text = String(value);
  if (!/^\d+(\.\d{1,2})?$/.test(text)) {
    context.addIssue({ code: 'custom', message: 'Invalid money amount' });
    return z.NEVER;
  }
  return new Prisma.Decimal(text);
});

const supplierBodySchema = z.object({
  /** Optional: the API assigns the next free supplier id when omitted. */
  id: z.coerce.bigint().positive().optional(),
  name: z.string().trim().min(1).max(100),
});

const supplierProductSchema = z.object({
  product_id: z.number().int().positive(),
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
    const query = paginationSchema.extend({ status: z.enum(['active', 'inactive', 'all']).default('all') }).parse(request.query);
    const where = {
      ...(query.q ? { name: { contains: query.q } } : {}),
      ...(query.status === 'all' ? {} : { is_active: query.status === 'active' }),
    };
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
    const supplier = await prisma.$transaction(async (tx) => {
      let id = data.id;
      if (!id) {
        const aggregate = await tx.suppliers.aggregate({ _max: { id: true } });
        id = (aggregate._max.id ?? 0n) + 1n;
      }
      return tx.suppliers.create({ data: { id, name: data.name } });
    });
    await writeAudit(request, {
      action: 'supplier.create',
      entityType: 'supplier',
      entityId: supplier.id,
      details: { name: supplier.name },
    });
    return sendOk(reply, supplier, 201);
  });

  app.get('/:id', async (request, reply) => {
    const { id } = bigIdParamSchema.parse(request.params);
    const supplier = await prisma.suppliers.findUnique({
      where: { id },
      include: {
        supplier_orders: { include: { products: true } },
        supplier_payments: true,
        supplier_debts: true,
        supplier_products: { include: { products: true } },
        confirmations: {
          include: { orders: { select: { id: true, order_number: true, status: true } } },
          orderBy: { requested_at: 'desc' },
          take: 50,
        },
      },
    });
    if (!supplier) notFound('Supplier not found');
    return sendOk(reply, supplier);
  });

  app.patch('/:id/status', async (request, reply) => {
    const { id } = bigIdParamSchema.parse(request.params);
    const { is_active } = z.object({ is_active: z.boolean() }).strict().parse(request.body);
    const existing = await prisma.suppliers.findUnique({ where: { id }, select: { id: true, is_active: true } });
    if (!existing) notFound('Supplier not found');
    const supplier = await prisma.suppliers.update({ where: { id }, data: { is_active } });
    await writeAudit(request, {
      action: is_active ? 'supplier.activate' : 'supplier.deactivate',
      entityType: 'supplier',
      entityId: id,
      details: { previous_is_active: existing.is_active, is_active },
    });
    return sendOk(reply, supplier);
  });

  /**
   * Links a product to this supplier. `products.supplier_id` remains the single
   * default supplier used by order intake; the join table keeps the full list.
   */
  app.post('/:id/products', async (request, reply) => {
    const { id } = bigIdParamSchema.parse(request.params);
    const body = supplierProductSchema.parse(request.body);

    const [supplier, product] = await prisma.$transaction([
      prisma.suppliers.findUnique({ where: { id } }),
      prisma.products.findUnique({ where: { id: body.product_id } }),
    ]);
    if (!supplier) notFound('Supplier not found');
    if (!supplier.is_active) conflict('Inactive suppliers cannot receive new product links');
    if (!product) notFound('Product not found');

    const existing = await prisma.supplier_products.findUnique({
      where: { supplier_id_product_id: { supplier_id: id, product_id: body.product_id } },
    });
    if (existing) conflict('Product is already linked to this supplier');

    const link = await prisma.$transaction(async (tx) => {
      await assertSupplierActive(tx, id, 'Inactive suppliers cannot receive new product links');
      if (product.supplier_id === null) {
        await tx.products.update({
          where: { id: product.id },
          data: { supplier_id: id, updated_at: new Date() },
        });
      }
      return tx.supplier_products.create({
        data: { supplier_id: id, product_id: body.product_id },
      });
    });

    await writeAudit(request, {
      action: 'supplier.product_link',
      entityType: 'supplier_product',
      entityId: `${id}:${body.product_id}`,
      details: { supplier_id: id.toString(), product_id: body.product_id },
    });

    return sendOk(reply, link, 201);
  });

  app.delete('/:id/products/:productId', async (request, reply) => {
    const params = z
      .object({
        id: z.coerce.bigint().positive(),
        productId: z.coerce.number().int().positive(),
      })
      .parse(request.params);

    const existing = await prisma.supplier_products.findUnique({
      where: {
        supplier_id_product_id: { supplier_id: params.id, product_id: params.productId },
      },
    });
    if (!existing) notFound('Supplier product link not found');

    await prisma.$transaction(async (tx) => {
      await tx.supplier_products.delete({
        where: {
          supplier_id_product_id: { supplier_id: params.id, product_id: params.productId },
        },
      });
      await tx.products.updateMany({
        where: { id: params.productId, supplier_id: params.id },
        data: { supplier_id: null, updated_at: new Date() },
      });
    });

    await writeAudit(request, {
      action: 'supplier.product_unlink',
      entityType: 'supplier_product',
      entityId: `${params.id}:${params.productId}`,
      details: { supplier_id: params.id.toString(), product_id: params.productId },
    });

    return sendOk(reply, { supplier_id: params.id.toString(), product_id: params.productId });
  });

  app.patch('/:id', async (request, reply) => {
    const { id } = bigIdParamSchema.parse(request.params);
    const data = supplierBodySchema.omit({ id: true }).partial().parse(request.body);
    const supplier = await prisma.suppliers.update({ where: { id }, data });
    await writeAudit(request, {
      action: 'supplier.update',
      entityType: 'supplier',
      entityId: id,
      details: data,
    });
    return sendOk(reply, supplier);
  });

  /**
   * Deletes only suppliers with no operational history. Any purchase order,
   * payment, debt, linked product or confirmation means the row must be kept
   * for the ledger and audit trail.
   */
  app.delete('/:id', async (request, reply) => {
    const { id } = bigIdParamSchema.parse(request.params);
    const supplier = await prisma.suppliers.findUnique({ where: { id } });
    if (!supplier) notFound('Supplier not found');

    const [orders, payments, debts, links, confirmations] = await prisma.$transaction([
      prisma.supplier_orders.count({ where: { supplier_id: id } }),
      prisma.supplier_payments.count({ where: { supplier_id: id } }),
      prisma.supplier_debts.count({ where: { supplier_id: id } }),
      prisma.supplier_products.count({ where: { supplier_id: id } }),
      prisma.supplier_confirmations.count({ where: { supplier_id: id } }),
    ]);

    if (orders + payments + debts + links + confirmations > 0) {
      conflict(
        'Supplier has orders, payments, debts, products or confirmations. Keep it for the audit trail.',
      );
    }

    await prisma.suppliers.delete({ where: { id } });
    await writeAudit(request, {
      action: 'supplier.delete',
      entityType: 'supplier',
      entityId: id,
      details: { name: supplier.name },
    });
    return sendOk(reply, { id: id.toString(), deleted: true });
  });

  app.post('/orders', async (request, reply) => {
    const body = supplierOrderSchema.parse(request.body);
    const totalCost = body.total_cost ?? body.buy_price.mul(body.quantity);
    if (body.paid_amount.gt(totalCost)) badRequest('Paid amount cannot exceed total cost');
    const remaining = totalCost.minus(body.paid_amount);
    const order = await prisma.$transaction(async (tx) => {
      await assertSupplierActive(tx, body.supplier_id, 'Inactive suppliers cannot receive new supplier orders');
      return tx.supplier_orders.create({
        data: {
          ...body,
          total_cost: totalCost,
          remaining_amount: remaining,
          payment_status: remaining.equals(0) ? 'paid' : body.paid_amount.gt(0) ? 'partial' : 'pending',
        },
      });
    });
    await writeAudit(request, {
      action: 'supplier_order.create',
      entityType: 'supplier_order',
      entityId: order.id,
      details: {
        supplier_id: body.supplier_id.toString(),
        product_id: body.product_id,
        quantity: body.quantity,
        total_cost: String(totalCost),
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
    await writeAudit(request, {
      action: 'supplier_payment.create',
      entityType: 'supplier_payment',
      entityId: payment.id,
      details: {
        supplier_id: body.supplier_id.toString(),
        supplier_order_id: body.supplier_order_id ?? null,
        amount: String(body.amount),
      },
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

async function assertSupplierActive(
  tx: Prisma.TransactionClient,
  id: bigint,
  inactiveMessage: string,
): Promise<void> {
  // Conditional no-op update both checks eligibility and takes a row write lock
  // until the order/link transaction commits, serializing against deactivation.
  const eligible = await tx.suppliers.updateMany({ where: { id, is_active: true }, data: { is_active: true } });
  if (eligible.count === 1) return;
  const supplier = await tx.suppliers.findUnique({ where: { id }, select: { id: true } });
  if (!supplier) notFound('Supplier not found');
  conflict(inactiveMessage);
}

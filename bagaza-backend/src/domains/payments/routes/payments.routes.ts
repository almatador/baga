import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { writeAudit } from '../../../core/audit/index.js';
import { prisma } from '../../../core/database/index.js';
import { badRequest, idParamSchema, notFound, pageArgs, paginationSchema, sendOk } from '../../../core/http/route-utils.js';

const invoiceCreateSchema = z.object({
  order_id: z.number().int().positive(),
  invoice_number: z.string().trim().min(1).max(50),
  status: z.string().trim().max(50).optional(),
});

export async function registerInvoicesRoutes(app: FastifyInstance) {
  app.get('/', async (request, reply) => {
    const query = paginationSchema.parse(request.query);
    const [items, total] = await prisma.$transaction([
      prisma.invoices.findMany({
        include: { orders: true },
        orderBy: { id: query.sortDir },
        ...pageArgs(query.page, query.limit),
      }),
      prisma.invoices.count(),
    ]);
    return sendOk(reply, { items, total, page: query.page, limit: query.limit });
  });

  app.post('/', async (request, reply) => {
    const body = invoiceCreateSchema.parse(request.body);
    const invoice = await prisma.$transaction(async (tx) => {
      const order = await tx.orders.findUnique({ where: { id: body.order_id } });
      if (!order) badRequest('Order not found');
      return tx.invoices.create({
        data: {
          order_id: body.order_id,
          invoice_number: body.invoice_number,
          total_amount: order.total_price,
          status: body.status ?? 'unpaid',
        },
      });
    });
    await writeAudit(request, {
      action: 'invoice.create',
      entityType: 'invoice',
      entityId: invoice.id,
      details: { order_id: body.order_id, invoice_number: body.invoice_number, status: invoice.status },
    });
    return sendOk(reply, invoice, 201);
  });

  app.get('/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const invoice = await prisma.invoices.findUnique({ where: { id }, include: { orders: true } });
    if (!invoice) notFound('Invoice not found');
    return sendOk(reply, invoice);
  });

  app.patch('/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const body = z.object({ status: z.string().trim().max(50) }).parse(request.body);
    const invoice = await prisma.invoices.update({ where: { id }, data: body });
    await writeAudit(request, {
      action: 'invoice.update',
      entityType: 'invoice',
      entityId: invoice.id,
      details: { status: invoice.status },
    });
    return sendOk(reply, invoice);
  });
}

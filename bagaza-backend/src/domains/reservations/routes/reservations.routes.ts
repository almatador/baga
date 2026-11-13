import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../../core/database/index.js';
import { idParamSchema, notFound, pageArgs, paginationSchema, sendOk } from '../../../core/http/route-utils.js';

const reservationBodySchema = z.object({
  product_id: z.number().int().positive(),
  full_name: z.string().trim().min(1).max(255),
  address: z.string().trim().min(1),
  phone: z.string().trim().min(5).max(20),
  alt_phone: z.string().trim().max(20).optional().nullable(),
  color: z.string().trim().min(1).max(50),
  shipping_price: z.coerce.number().nonnegative(),
  total_price: z.coerce.number().nonnegative(),
  payment_status: z.enum(['pending', 'approved', 'rejected', 'paid', 'cancelled']).optional(),
  payment_method: z.string().trim().max(50).optional().nullable(),
  supplier_approved: z.boolean().optional(),
  supplier_id: z.coerce.bigint().positive().optional().nullable(),
});

export async function registerReservationsRoutes(app: FastifyInstance) {
  app.get('/', async (request, reply) => {
    const query = paginationSchema.parse(request.query);
    const where = query.q
      ? { OR: [{ full_name: { contains: query.q } }, { phone: { contains: query.q } }] }
      : {};
    const [items, total] = await prisma.$transaction([
      prisma.reservations.findMany({
        where,
        include: { products: true, suppliers: true },
        orderBy: { id: query.sortDir },
        ...pageArgs(query.page, query.limit),
      }),
      prisma.reservations.count({ where }),
    ]);
    return sendOk(reply, { items, total, page: query.page, limit: query.limit });
  });

  app.get('/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const reservation = await prisma.reservations.findUnique({
      where: { id },
      include: { products: true, suppliers: true, supplier_orders: true },
    });
    if (!reservation) notFound('Reservation not found');
    return sendOk(reply, reservation);
  });

  app.post('/', async (request, reply) => {
    const data = reservationBodySchema.parse(request.body);
    const reservation = await prisma.reservations.create({
      data,
      include: { products: true, suppliers: true },
    });
    return sendOk(reply, reservation, 201);
  });

  app.patch('/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const data = reservationBodySchema.partial().parse(request.body);
    const reservation = await prisma.reservations.update({
      where: { id },
      data,
      include: { products: true, suppliers: true },
    });
    return sendOk(reply, reservation);
  });
}

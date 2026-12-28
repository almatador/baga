import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../../core/database/index.js';
import { badRequest, idParamSchema, notFound, pageArgs, paginationSchema, sendOk } from '../../../core/http/route-utils.js';
import { adjustStock, receiveStock } from '../services/stock.service.js';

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

  // ── Variant-level stock (source of truth for the new order flow) ──────────

  app.get('/variants', async (request, reply) => {
    const query = paginationSchema.extend({
      product_id: z.coerce.number().int().positive().optional(),
      low_stock: z.coerce.boolean().optional(),
    }).parse(request.query);

    const where = {
      ...(query.product_id ? { product_id: query.product_id } : {}),
      ...(query.q
        ? {
            OR: [
              { sku: { contains: query.q } },
              { color: { contains: query.q } },
              { products: { name: { contains: query.q } } },
            ],
          }
        : {}),
    };

    const [items, total] = await prisma.$transaction([
      prisma.product_variants.findMany({
        where,
        include: { products: { select: { id: true, name: true, code: true } } },
        orderBy: { id: query.sortDir },
        ...pageArgs(query.page, query.limit),
      }),
      prisma.product_variants.count({ where }),
    ]);

    if (!query.low_stock) {
      const rows = items.map((variant) => ({
        ...variant,
        available_qty: variant.stock_qty - variant.reserved_qty,
      }));
      return sendOk(reply, { items: rows, total, page: query.page, limit: query.limit });
    }

    // `stock_qty - reserved_qty` is computed; filter before paginating so the
    // total matches what the user sees (the old code filtered after LIMIT).
    const candidates = await prisma.product_variants.findMany({
      where,
      include: { products: { select: { id: true, name: true, code: true } } },
      orderBy: { id: query.sortDir },
      take: 5_000,
    });
    const lowRows = candidates
      .map((variant) => ({
        ...variant,
        available_qty: variant.stock_qty - variant.reserved_qty,
      }))
      .filter((variant) => variant.available_qty <= 3);

    return sendOk(reply, {
      items: lowRows.slice((query.page - 1) * query.limit, query.page * query.limit),
      total: lowRows.length,
      page: query.page,
      limit: query.limit,
    });
  });

  app.get('/variants/:variantId/movements', async (request, reply) => {
    const { variantId } = z
      .object({ variantId: z.coerce.number().int().positive() })
      .parse(request.params);
    const query = paginationSchema.parse(request.query);

    const where = { variant_id: variantId };
    const [items, total] = await prisma.$transaction([
      prisma.stock_movements.findMany({
        where,
        orderBy: { id: 'desc' },
        ...pageArgs(query.page, query.limit),
      }),
      prisma.stock_movements.count({ where }),
    ]);

    return sendOk(reply, { items, total, page: query.page, limit: query.limit });
  });

  app.post('/variants/:variantId/receive', async (request, reply) => {
    const { variantId } = z
      .object({ variantId: z.coerce.number().int().positive() })
      .parse(request.params);
    const body = z
      .object({
        quantity: z.number().int().positive().max(100000),
        note: z.string().trim().max(500).optional(),
      })
      .parse(request.body);

    const result = await prisma.$transaction(async (tx) => {
      await receiveStock(tx, {
        variantId,
        quantity: body.quantity,
        actor: { type: 'admin', id: request.auth?.userId ?? null },
        note: body.note ?? 'Stock received',
      });
      return tx.product_variants.findUniqueOrThrow({ where: { id: variantId } });
    });

    return sendOk(reply, result);
  });

  app.post('/variants/:variantId/adjust', async (request, reply) => {
    const { variantId } = z
      .object({ variantId: z.coerce.number().int().positive() })
      .parse(request.params);
    const body = z
      .object({
        delta: z.number().int().optional(),
        absolute: z.number().int().nonnegative().optional(),
        note: z.string().trim().min(3).max(500),
        movement: z.enum(['adjust', 'damage']).default('adjust'),
      })
      .refine((value) => value.delta !== undefined || value.absolute !== undefined, {
        message: 'delta or absolute is required',
      })
      .parse(request.body);

    const result = await prisma.$transaction(async (tx) => {
      await adjustStock(tx, {
        variantId,
        delta: body.delta,
        absolute: body.absolute,
        actor: { type: 'admin', id: request.auth?.userId ?? null },
        note: body.note,
        movement: body.movement,
      });
      return tx.product_variants.findUniqueOrThrow({ where: { id: variantId } });
    });

    return sendOk(reply, result);
  });
}

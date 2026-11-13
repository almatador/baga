import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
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

const productImageSchema = z.object({
  url: z.string().trim().min(1),
  color: z.string().trim().max(100).optional().nullable(),
});

const productCreateSchema = z.object({
  name: z.string().trim().min(1).max(255),
  buy_price: z.coerce.number().nonnegative(),
  sell_price: z.coerce.number().nonnegative(),
  size: z.string().trim().min(1).max(50),
  description: z.string().optional().nullable(),
  category_id: z.number().int().positive().optional().nullable(),
  quantity: z.number().int().nonnegative().optional(),
  supplier_id: z.coerce.bigint().positive().optional().nullable(),
  images: z.array(productImageSchema).max(20).optional(),
});

const productUpdateSchema = productCreateSchema.partial();
const productQuerySchema = paginationSchema.extend({
  category_id: z.coerce.number().int().positive().optional(),
  min_price: z.coerce.number().nonnegative().optional(),
  max_price: z.coerce.number().nonnegative().optional(),
  in_stock: z.coerce.boolean().optional(),
  sortBy: z.enum(['id', 'created_at', 'sell_price', 'quantity', 'name']).default('created_at'),
});

export async function registerProductsRoutes(app: FastifyInstance) {
  app.get('/', async (request, reply) => {
    const query = productQuerySchema.parse(request.query);
    const where = {
      ...(query.q ? { name: { contains: query.q } } : {}),
      ...(query.category_id ? { category_id: query.category_id } : {}),
      ...(query.in_stock ? { quantity: { gt: 0 } } : {}),
      ...((query.min_price !== undefined || query.max_price !== undefined)
        ? {
            sell_price: {
              ...(query.min_price !== undefined ? { gte: query.min_price } : {}),
              ...(query.max_price !== undefined ? { lte: query.max_price } : {}),
            },
          }
        : {}),
    };

    const [items, total] = await prisma.$transaction([
      prisma.products.findMany({
        where,
        include: { categories: true, product_images: true },
        orderBy: { [query.sortBy]: query.sortDir },
        ...pageArgs(query.page, query.limit),
      }),
      prisma.products.count({ where }),
    ]);
    return sendOk(reply, { items, total, page: query.page, limit: query.limit });
  });

  app.get('/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const product = await prisma.products.findUnique({
      where: { id },
      include: { categories: true, product_images: true, supplier_products: true },
    });
    if (!product) notFound('Product not found');
    return sendOk(reply, product);
  });

  app.post('/', async (request, reply) => {
    const { images, ...body } = productCreateSchema.parse(request.body);
    const product = await prisma.products.create({
      data: {
        ...body,
        updated_at: new Date(),
        product_images: images?.length ? { create: images } : undefined,
      },
      include: { categories: true, product_images: true },
    });
    return sendOk(reply, product, 201);
  });

  app.patch('/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const { images, ...body } = productUpdateSchema.parse(request.body);
    const product = await prisma.products.update({
      where: { id },
      data: {
        ...body,
        updated_at: new Date(),
        ...(images ? { product_images: { deleteMany: {}, create: images } } : {}),
      },
      include: { categories: true, product_images: true },
    });
    return sendOk(reply, product);
  });

  app.delete('/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const linkedOrders = await prisma.orders.count({ where: { product_id: id } });
    if (linkedOrders > 0) conflict('Product has orders and cannot be deleted safely');
    const product = await prisma.products.delete({ where: { id } });
    return sendOk(reply, product);
  });

  app.post('/:id/images', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const data = productImageSchema.parse(request.body);
    const exists = await prisma.products.count({ where: { id } });
    if (!exists) badRequest('Product does not exist');
    const image = await prisma.product_images.create({ data: { ...data, product_id: id } });
    return sendOk(reply, image, 201);
  });

  app.delete('/:id/images/:imageId', async (request, reply) => {
    const params = z.object({ id: z.coerce.number(), imageId: z.coerce.number() }).parse(request.params);
    const existing = await prisma.product_images.findFirst({
      where: { id: params.imageId, product_id: params.id },
    });
    if (!existing) notFound('Product image not found');
    const image = await prisma.product_images.delete({ where: { id: params.imageId } });
    return sendOk(reply, image);
  });
}

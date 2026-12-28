import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { writeAudit } from '../../../core/audit/index.js';
import { prisma } from '../../../core/database/index.js';
import {
  conflict,
  idParamSchema,
  notFound,
  pageArgs,
  paginationSchema,
  sendOk,
} from '../../../core/http/route-utils.js';

const categoryBodySchema = z.object({
  name: z.string().trim().min(1).max(255),
});

export async function registerCategoriesRoutes(app: FastifyInstance) {
  app.get('/', async (request, reply) => {
    const query = paginationSchema.parse(request.query);
    const where = query.q ? { name: { contains: query.q } } : {};
    const [items, total] = await prisma.$transaction([
      prisma.categories.findMany({
        where,
        include: { _count: { select: { products: true } } },
        orderBy: { id: query.sortDir },
        ...pageArgs(query.page, query.limit),
      }),
      prisma.categories.count({ where }),
    ]);
    return sendOk(reply, { items, total, page: query.page, limit: query.limit });
  });

  app.get('/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const category = await prisma.categories.findUnique({
      where: { id },
      include: { products: true },
    });
    if (!category) notFound('Category not found');
    return sendOk(reply, category);
  });

  app.post('/', async (request, reply) => {
    const data = categoryBodySchema.parse(request.body);
    const category = await prisma.categories.create({ data });
    await writeAudit(request, {
      action: 'category.create',
      entityType: 'category',
      entityId: category.id,
      details: { name: category.name },
    });
    return sendOk(reply, category, 201);
  });

  app.patch('/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const data = categoryBodySchema.partial().parse(request.body);
    const category = await prisma.categories.update({ where: { id }, data });
    await writeAudit(request, {
      action: 'category.update',
      entityType: 'category',
      entityId: category.id,
      details: data,
    });
    return sendOk(reply, category);
  });

  app.delete('/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const linked = await prisma.products.count({ where: { category_id: id } });
    if (linked > 0) {
      conflict(`Cannot delete a category that still has ${linked} product(s). Move them first.`);
    }
    const category = await prisma.categories.delete({ where: { id } });
    await writeAudit(request, {
      action: 'category.delete',
      entityType: 'category',
      entityId: category.id,
      details: { name: category.name },
    });
    return sendOk(reply, category);
  });
}

import type { FastifyInstance } from 'fastify';
import type { Prisma } from '@prisma/client';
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
import { moneyToString, money } from '../../../core/utils/money.js';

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

  // ── Variants ──────────────────────────────────────────────────────────────

  app.get('/:id/variants', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const variants = await prisma.product_variants.findMany({
      where: { product_id: id },
      orderBy: [{ color: 'asc' }, { size: 'asc' }],
    });
    return sendOk(reply, variants);
  });

  app.post('/:id/variants', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const body = variantSchema.parse(request.body);

    const product = await prisma.products.findUnique({ where: { id } });
    if (!product) notFound('Product not found');

    return prisma.$transaction(async (tx) => {
      const exists = await tx.product_variants.findFirst({
        where: { product_id: id, color: body.color, size: body.size ?? '' },
      });
      if (exists) conflict(`Variant ${body.color}/${body.size ?? ''} already exists`);

      const sku = body.sku?.trim() || (await nextSku(tx, product, body.color, body.size ?? ''));

      const variant = await tx.product_variants.create({
        data: {
          product_id: id,
          sku,
          color: body.color,
          size: body.size ?? '',
          stock_qty: body.stock_qty ?? 0,
          buy_price: body.buy_price ?? product.buy_price,
          sell_price: body.sell_price ?? product.sell_price,
        },
      });

      if ((body.stock_qty ?? 0) > 0) {
        await tx.stock_movements.create({
          data: {
            variant_id: variant.id,
            movement: 'purchase',
            quantity: body.stock_qty ?? 0,
            qty_before: 0,
            qty_after: body.stock_qty ?? 0,
            actor_type: 'admin',
            actor_id: request.auth?.userId ?? null,
            note: 'Opening stock when the variant was created',
          },
        });
      }

      return sendOk(reply, variant, 201);
    });
  });

  app.patch('/:id/variants/:variantId', async (request, reply) => {
    const params = z
      .object({ id: z.coerce.number().int().positive(), variantId: z.coerce.number().int().positive() })
      .parse(request.params);
    const body = variantUpdateSchema.parse(request.body);

    const existing = await prisma.product_variants.findFirst({
      where: { id: params.variantId, product_id: params.id },
    });
    if (!existing) notFound('Variant not found');

    // Stock is intentionally NOT editable here — it must go through
    // /inventory/variants/:id/(receive|adjust) so a movement row is always written.
    const variant = await prisma.product_variants.update({
      where: { id: params.variantId },
      data: {
        ...(body.color !== undefined ? { color: body.color } : {}),
        ...(body.size !== undefined ? { size: body.size } : {}),
        ...(body.buy_price !== undefined ? { buy_price: body.buy_price } : {}),
        ...(body.sell_price !== undefined ? { sell_price: body.sell_price } : {}),
        ...(body.is_active !== undefined ? { is_active: body.is_active } : {}),
      },
    });
    return sendOk(reply, variant);
  });

  // ── Publish to WhatsApp groups ────────────────────────────────────────────

  app.post('/:id/publish', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const body = publishSchema.parse(request.body ?? {});

    const product = await prisma.products.findUnique({
      where: { id },
      include: {
        product_images: true,
        variants: { where: { is_active: true }, orderBy: [{ color: 'asc' }, { size: 'asc' }] },
      },
    });
    if (!product) notFound('Product not found');
    if (product.status !== 'active') conflict('Inactive products cannot be published');

    if (!product.code) {
      // Stable, human-readable code. The publish message must always contain one.
      const code = body.code?.trim() || `BGZ-P${product.id}`;
      const clash = await prisma.products.count({ where: { code } });
      if (clash) conflict(`Product code "${code}" is already used`);
      await prisma.products.update({ where: { id }, data: { code } });
      product.code = code;
    }

    const message = renderPublishMessage(product, body.price_override ?? null);

    if (!body.dry_run) {
      await prisma.products.update({
        where: { id },
        data: { status: 'published', updated_at: new Date() },
      });
    }

    return sendOk(reply, {
      product_id: product.id,
      code: product.code,
      message,
      images: product.product_images.map((image) => image.url),
      dryRun: Boolean(body.dry_run),
    });
  });
}

const variantSchema = z.object({
  color: z.string().trim().min(1).max(50),
  size: z.string().trim().max(50).optional(),
  sku: z.string().trim().min(1).max(64).optional(),
  stock_qty: z.number().int().nonnegative().max(100000).optional(),
  buy_price: z.coerce.number().nonnegative().optional(),
  sell_price: z.coerce.number().nonnegative().optional(),
});

const variantUpdateSchema = z.object({
  color: z.string().trim().min(1).max(50).optional(),
  size: z.string().trim().max(50).optional(),
  buy_price: z.coerce.number().nonnegative().optional().nullable(),
  sell_price: z.coerce.number().nonnegative().optional().nullable(),
  is_active: z.boolean().optional(),
});

const publishSchema = z.object({
  code: z.string().trim().min(1).max(64).optional(),
  price_override: z.union([z.string(), z.number()]).optional().nullable(),
  dry_run: z.boolean().optional(),
});

async function nextSku(
  tx: Prisma.TransactionClient,
  product: { id: number; code: string | null },
  color: string,
  size: string,
): Promise<string> {
  const base = `${product.code ?? `P${product.id}`}-${slug(color)}${size ? `-${slug(size)}` : ''}`;
  let candidate = base.toUpperCase();
  let suffix = 1;
  while (await tx.product_variants.findUnique({ where: { sku: candidate } })) {
    suffix += 1;
    candidate = `${base.toUpperCase()}-${suffix}`;
  }
  return candidate;
}

function slug(value: string): string {
  return value
    .trim()
    .replace(/[\s/\\]+/g, '-')
    .replace(/[^A-Za-z0-9\u0600-\u06FF-]/g, '')
    .slice(0, 20) || 'X';
}

function renderPublishMessage(
  product: {
    name: string;
    code: string | null;
    brand: string | null;
    material: string | null;
    sell_price: unknown;
    promotional_price: unknown;
    variants: Array<{ color: string; size: string; sell_price: unknown }>;
  },
  priceOverride: string | number | null,
): string {
  const prices = product.variants
    .map((variant) => variant.sell_price)
    .filter((value) => value !== null && value !== undefined)
    .map((value) => money(value as never));

  const effective =
    priceOverride !== null && priceOverride !== undefined
      ? money(priceOverride as never)
      : product.promotional_price
        ? money(product.promotional_price as never)
        : prices[0] ?? money(product.sell_price as never);

  const colors = [...new Set(product.variants.map((variant) => variant.color))];
  const sizes = [...new Set(product.variants.map((variant) => variant.size).filter(Boolean))];

  const lines = [
    `👜 ${product.name}`,
    `كود المنتج: ${product.code}`,
  ];
  if (product.brand) lines.push(`الماركة: ${product.brand}`);
  if (product.material) lines.push(`الخامة: ${product.material}`);
  if (colors.length) lines.push(`الألوان المتاحة: ${colors.join(' / ')}`);
  if (sizes.length) lines.push(`المقاسات: ${sizes.join(' / ')}`);
  lines.push(`السعر: ${moneyToString(effective)} ج.م`);
  lines.push('');
  lines.push('للطلب ابعت الكود + اللون + المقاس 👌');

  return lines.join('\n');
}

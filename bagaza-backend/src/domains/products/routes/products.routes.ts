import type { FastifyInstance } from 'fastify';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { writeAudit } from '../../../core/audit/index.js';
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
import { buildProductBroadcast } from '../services/publish.service.js';
import { deleteImageByUrl, saveImage } from '../services/upload.service.js';

const productImageSchema = z.object({
  url: z.string().trim().min(1),
  color: z.string().trim().max(100).optional().nullable(),
});

const productCreateSchema = z.object({
  name: z.string().trim().min(1).max(255),
  /** Stable code customers type in WhatsApp (BGZ-P12). Optional until publish. */
  code: z.string().trim().min(2).max(64).optional().nullable(),
  buy_price: z.coerce.number().nonnegative(),
  sell_price: z.coerce.number().nonnegative(),
  size: z.string().trim().min(1).max(50),
  description: z.string().optional().nullable(),
  category_id: z.number().int().positive().optional().nullable(),
  quantity: z.number().int().nonnegative().optional(),
  supplier_id: z.coerce.bigint().positive().optional().nullable(),
  brand: z.string().trim().max(100).optional().nullable(),
  material: z.string().trim().max(100).optional().nullable(),
  promotional_price: z.coerce.number().nonnegative().optional().nullable(),
  availability_mode: z.enum(['stock', 'supplier']).optional(),
  status: z.enum(['active', 'draft', 'archived', 'published']).optional(),
  republish_interval_hours: z.number().int().positive().max(720).optional().nullable(),
  images: z.array(productImageSchema).max(20).optional(),
});

const productUpdateSchema = productCreateSchema.partial();
const productQuerySchema = paginationSchema.extend({
  category_id: z.coerce.number().int().positive().optional(),
  min_price: z.coerce.number().nonnegative().optional(),
  max_price: z.coerce.number().nonnegative().optional(),
  in_stock: z.coerce.boolean().optional(),
  status: z.enum(['active', 'draft', 'archived', 'published']).optional(),
  sortBy: z.enum(['id', 'created_at', 'sell_price', 'quantity', 'name']).default('created_at'),
});

export async function registerProductsRoutes(app: FastifyInstance) {
  app.get('/', async (request, reply) => {
    const query = productQuerySchema.parse(request.query);
    const where = {
      ...(query.q ? { name: { contains: query.q } } : {}),
      ...(query.category_id ? { category_id: query.category_id } : {}),
      ...(query.in_stock ? { quantity: { gt: 0 } } : {}),
      ...(query.status ? { status: query.status } : {}),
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
    await writeAudit(request, {
      action: 'product.create',
      entityType: 'product',
      entityId: product.id,
      details: { code: product.code, name: product.name, images: images?.length ?? 0 },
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
    await writeAudit(request, {
      action: 'product.update',
      entityType: 'product',
      entityId: id,
      details: {
        fields: Object.keys(body),
        images_replaced: images ? images.length : 0,
      },
    });
    return sendOk(reply, product);
  });

  app.delete('/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const variants = await prisma.product_variants.findMany({
      where: { product_id: id },
      select: { id: true },
    });
    const variantIds = variants.map((variant) => variant.id);

    const [linkedOrders, linkedItems, supplierOrders, reservations] = await prisma.$transaction([
      prisma.orders.count({ where: { product_id: id } }),
      prisma.order_items.count({ where: { variant_id: { in: variantIds } } }),
      prisma.supplier_orders.count({ where: { product_id: id } }),
      prisma.reservations.count({ where: { product_id: id } }),
    ]);

    if (linkedOrders + linkedItems + supplierOrders + reservations > 0) {
      conflict(
        'Product has order, supplier or reservation history. Archive it (status=archived) instead of deleting it',
      );
    }

    const product = await prisma.products.delete({ where: { id } });
    await writeAudit(request, {
      action: 'product.delete',
      entityType: 'product',
      entityId: id,
      details: { code: product.code, name: product.name },
    });
    return sendOk(reply, product);
  });

  app.post('/:id/images', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const data = productImageSchema.parse(request.body);
    const exists = await prisma.products.count({ where: { id } });
    if (!exists) badRequest('Product does not exist');
    const image = await prisma.product_images.create({ data: { ...data, product_id: id } });
    await writeAudit(request, {
      action: 'product.image_add',
      entityType: 'product_image',
      entityId: image.id,
      details: { product_id: id, url: image.url },
    });
    return sendOk(reply, image, 201);
  });

  /** Direct file upload (JPEG/PNG/WebP). `color` is an optional multipart field. */
  app.post('/:id/images/upload', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const exists = await prisma.products.count({ where: { id } });
    if (!exists) notFound('Product not found');

    const part = await request.file();
    if (!part) badRequest('No image file was uploaded');

    const buffer = await part.toBuffer();
    const uploaded = await saveImage(buffer);

    const colorField = part.fields?.color;
    const rawColor = Array.isArray(colorField) ? colorField[0] : colorField;
    const color =
      rawColor && 'value' in rawColor ? String(rawColor.value).trim().slice(0, 100) : null;

    const image = await prisma.product_images.create({
      data: {
        product_id: id,
        url: uploaded.url,
        color: color || null,
      },
    });

    await writeAudit(request, {
      action: 'product.image_upload',
      entityType: 'product_image',
      entityId: image.id,
      details: { product_id: id, url: image.url },
    });

    return sendOk(reply, image, 201);
  });

  app.delete('/:id/images/:imageId', async (request, reply) => {
    const params = z.object({ id: z.coerce.number(), imageId: z.coerce.number() }).parse(request.params);
    const existing = await prisma.product_images.findFirst({
      where: { id: params.imageId, product_id: params.id },
    });
    if (!existing) notFound('Product image not found');
    const image = await prisma.product_images.delete({ where: { id: params.imageId } });
    await deleteImageByUrl(existing.url);
    await writeAudit(request, {
      action: 'product.image_delete',
      entityType: 'product_image',
      entityId: params.imageId,
      details: { product_id: params.id, url: existing.url },
    });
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

    const variant = await prisma.$transaction(async (tx) => {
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

      return variant;
    });

    await writeAudit(request, {
      action: 'product.variant_create',
      entityType: 'product_variant',
      entityId: variant.id,
      details: {
        product_id: id,
        sku: variant.sku,
        color: variant.color,
        size: variant.size,
        stock_qty: variant.stock_qty,
      },
    });

    return sendOk(reply, variant, 201);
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
    await writeAudit(request, {
      action: 'product.variant_update',
      entityType: 'product_variant',
      entityId: params.variantId,
      details: { product_id: params.id, fields: Object.keys(body), values: body },
    });
    return sendOk(reply, variant);
  });

  // ── Publish to WhatsApp groups ────────────────────────────────────────────

  app.post('/:id/publish', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const body = publishSchema.parse(request.body ?? {});

    const broadcast = await buildProductBroadcast(id, {
      priceOverride: body.price_override ?? null,
      assignCode: body.code,
    });

    if (!body.dry_run) {
      await prisma.products.update({
        where: { id },
        data: { status: 'published', updated_at: new Date() },
      });
      await writeAudit(request, {
        action: 'product.publish',
        entityType: 'product',
        entityId: id,
        details: { code: broadcast.code, images: broadcast.images.length },
      });
    }

    return sendOk(reply, {
      product_id: id,
      code: broadcast.code,
      message: broadcast.text,
      images: broadcast.images,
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

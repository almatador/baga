import { prisma } from '../../../core/database/index.js';
import { badRequest, notFound } from '../../../core/http/route-utils.js';
import { money, moneyToString } from '../../../core/utils/money.js';

/**
 * Single source of truth for the text we publish to WhatsApp groups.
 * The same renderer is used by the admin "publish preview" and by the
 * distribution worker, so the preview can never drift from what is sent.
 */
export function renderPublishMessage(
  product: {
    name: string;
    code: string | null;
    brand: string | null;
    material: string | null;
    sell_price: unknown;
    promotional_price: unknown;
    variants: Array<{ color: string; size: string; sell_price: unknown }>;
  },
  priceOverride: string | number | null = null,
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

  const lines = [`👜 ${product.name}`, `كود المنتج: ${product.code}`];
  if (product.brand) lines.push(`الماركة: ${product.brand}`);
  if (product.material) lines.push(`الخامة: ${product.material}`);
  if (colors.length) lines.push(`الألوان المتاحة: ${colors.join(' / ')}`);
  if (sizes.length) lines.push(`المقاسات: ${sizes.join(' / ')}`);
  lines.push(`السعر: ${moneyToString(effective)} ج.م`);
  lines.push('');
  lines.push('للطلب ابعت الكود + اللون + المقاس 👌');

  return lines.join('\n');
}

export type ProductBroadcastPayload = {
  text: string;
  images: string[];
  productId: number;
  code: string;
};

/** Loads the product, ensures it has a code, and builds the broadcast payload. */
export async function buildProductBroadcast(
  productId: number,
  options: { priceOverride?: string | number | null; assignCode?: string } = {},
): Promise<ProductBroadcastPayload> {
  const product = await prisma.products.findUnique({
    where: { id: productId },
    include: {
      product_images: true,
      variants: {
        where: { is_active: true },
        orderBy: [{ color: 'asc' }, { size: 'asc' }],
      },
    },
  });

  if (!product) notFound('Product not found');
  if (product.status !== 'active') badRequest('Only active products can be broadcast');

  if (!product.code) {
    const code = options.assignCode?.trim() || `BGZ-P${product.id}`;
    const clash = await prisma.products.count({ where: { code } });
    if (clash) badRequest(`Product code "${code}" is already used`);
    await prisma.products.update({ where: { id: product.id }, data: { code } });
    product.code = code;
  }

  return {
    productId: product.id,
    code: product.code,
    text: renderPublishMessage(product, options.priceOverride ?? null),
    images: product.product_images.map((image) => image.url),
  };
}

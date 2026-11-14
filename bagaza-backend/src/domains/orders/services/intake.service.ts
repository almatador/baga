import { prisma } from '../../../core/database/index.js';
import { badRequest } from '../../../core/http/route-utils.js';
import { createOrder, type Actor, type CreateOrderInput } from './orders.service.js';
import type { OrderSource } from '../constants/order-state.js';
import {
  buildClarificationQuestions,
  parseOrderMessage,
  type CatalogProduct,
  type ParsedIntake,
} from './intake.parser.js';

export {
  buildClarificationQuestions,
  normalizeText,
  parseOrderMessage,
  type CatalogProduct,
  type CatalogVariant,
  type ParsedIntake,
} from './intake.parser.js';

/**
 * Deterministic order intake — v0.
 *
 * Hard rules:
 *   • No LLM in this path. Parsing is pure string matching against the real catalog.
 *   • Price is NEVER taken from the message. It always comes from the variant.
 *   • If anything is ambiguous we return questions instead of guessing.
 *
 * The same function will be called by the WhatsApp engine once it is wired up.
 */

export type IntakeRequest = {
  text: string;
  phone?: string;
  customer_id?: number;
  source?: OrderSource;
  group_id?: number | null;
};

export type IntakeOutcome =
  | { kind: 'created'; order: unknown; parsed: Extract<ParsedIntake, { matched: true }> }
  | {
      kind: 'needs_info';
      questions: string[];
      parsed: Extract<ParsedIntake, { matched: true }>;
    }
  | { kind: 'ignored'; reason: string };

export async function intakeMessage(input: IntakeRequest, actor: Actor): Promise<IntakeOutcome> {
  const catalog = await loadCatalog();
  const parsed = parseOrderMessage(input.text, catalog);

  if (!parsed.matched) {
    return { kind: 'ignored', reason: parsed.reason };
  }

  if (parsed.missing.length) {
    return {
      kind: 'needs_info',
      questions: buildClarificationQuestions(parsed, catalog),
      parsed,
    };
  }

  if (!input.phone && !input.customer_id) {
    badRequest('A phone number or customer id is required to place the order');
  }

  const orderInput: CreateOrderInput = {
    customer: input.customer_id ? { id: input.customer_id } : { phone: input.phone as string },
    source: input.source ?? 'dm',
    group_id: input.group_id ?? null,
    address: null,
    note: `Intake v0 · رسالة العميل: ${input.text.slice(0, 500)}`,
    items: [{ variant_id: parsed.variantId, quantity: parsed.quantity }],
  };

  const { order } = await createOrder(orderInput, actor);
  return { kind: 'created', order, parsed };
}

export async function loadCatalog(): Promise<CatalogProduct[]> {
  const products = await prisma.products.findMany({
    where: { code: { not: null }, status: 'active' },
    select: {
      id: true,
      code: true,
      name: true,
      availability_mode: true,
      variants: {
        where: { is_active: true },
        select: { id: true, color: true, size: true, stock_qty: true, reserved_qty: true },
      },
    },
    take: 1000,
  });

  return products
    .filter((product): product is typeof product & { code: string } => Boolean(product.code))
    .map((product) => ({
      id: product.id,
      code: product.code,
      name: product.name,
      availability_mode: product.availability_mode,
      variants: product.variants,
    }));
}

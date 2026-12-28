import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma, transaction } from '../../../core/database/index.js';
import { badRequest, conflict, notFound } from '../../../core/http/route-utils.js';
import { isNegative, money, parseMoneyInput, roundMoney, ZERO } from '../../../core/utils/money.js';
import { accounts, orderPostings, postLedger } from '../../finance/services/ledger.service.js';
import type { Actor } from '../../orders/services/orders.service.js';

/**
 * Provider-agnostic payment intents.
 *
 * BAGAZA never talks to a payment gateway directly. The admin (or the storefront
 * later) creates an intent, the customer pays through whatever provider the shop
 * uses, and a signed webhook — or a manual admin action — marks it paid.
 *
 * Money is only recognized when an intent flips to `paid`, and that flip is a
 * compare-and-set, so replayed webhooks can never post cash twice.
 */

export const PAYMENT_PROVIDERS = [
  'manual',
  'cod',
  'instapay',
  'vodafone_cash',
  'fawry',
  'paymob',
  'stripe',
] as const;

export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];

export function assertWebhookPaymentMatch(
  intent: { provider: string; amount: Prisma.Decimal | string | number },
  provider: PaymentProvider,
  receivedAmount?: string | number | null,
) {
  if (intent.provider !== provider) conflict('Payment provider mismatch for payment intent');
  if (receivedAmount !== undefined && receivedAmount !== null) {
    const parsed = parseMoneyInput(receivedAmount);
    if (!parsed || !parsed.eq(money(intent.amount))) conflict('Payment amount mismatch for payment intent');
  }
}

/** New payment intents are only retained for historical prepaid orders. */
export function assertPaymentIntentAllowed(paymentMethod: string) {
  if (paymentMethod === 'cod') {
    conflict('Online payment intents are outside the current COD-only release scope');
  }
}

export type CreateIntentInput = {
  provider: PaymentProvider;
  amount?: string | number | null;
  reference?: string | null;
};

export async function createPaymentIntent(orderId: number, input: CreateIntentInput, actor: Actor) {
  return transaction(async (tx) => {
    const order = await tx.orders.findUnique({ where: { id: orderId } });
    if (!order) notFound('Order not found');
    if (order.status === 'cancelled' || order.status === 'returned') {
      conflict(`Cannot take payment for a ${order.status} order`);
    }
    assertPaymentIntentAllowed(order.payment_method);

    const total = money(order.total_price);
    const amount = roundMoney(
      input.amount === null || input.amount === undefined || input.amount === ''
        ? total
        : parseMoneyOrZero(input.amount),
    );

    if (amount.lte(ZERO)) badRequest('Payment amount must be greater than zero');
    if (amount.gt(total)) {
      badRequest(`Payment amount ${amount.toFixed(2)} exceeds order total ${total.toFixed(2)}`);
    }

    const reference =
      input.reference?.trim() ||
      `${input.provider.toUpperCase()}-${order.id}-${randomBytes(6).toString('hex').toUpperCase()}`;

    const intent = await tx.payment_intents.create({
      data: {
        order_id: order.id,
        provider: input.provider,
        reference,
        amount,
        status: 'pending',
      },
    });

    await tx.order_status_history.create({
      data: {
        order_id: order.id,
        field: 'payment_status',
        from_value: order.payment_status,
        to_value: order.payment_status,
        actor_type: actor.type,
        actor_id: actor.id ?? null,
        reason: `Payment intent ${reference} created for ${amount.toFixed(2)} ج.م (${input.provider})`,
      },
    });

    return intent;
  });
}

export async function listPaymentIntents(orderId: number) {
  return prisma.payment_intents.findMany({
    where: { order_id: orderId },
    orderBy: { created_at: 'desc' },
  });
}

/**
 * Flips an intent to paid and recognizes the cash exactly once.
 * Safe to call from a webhook retry, the admin UI, or a reconciliation job.
 */
export async function markIntentPaid(
  reference: string,
  input: {
    paidAt?: Date | null;
    payload?: Prisma.InputJsonValue | null;
    proofUrl?: string | null;
    expectedProvider?: PaymentProvider;
    expectedAmount?: string | number | null;
  } = {},
) {
  return transaction(async (tx) => {
    const intent = await tx.payment_intents.findUnique({ where: { reference } });
    if (!intent) notFound(`Payment intent ${reference} not found`);
    if (input.expectedProvider) assertWebhookPaymentMatch(intent, input.expectedProvider, input.expectedAmount);

    const claimed = await tx.payment_intents.updateMany({
      where: { id: intent.id, status: { not: 'paid' } },
      data: {
        status: 'paid',
        paid_at: input.paidAt ?? new Date(),
        ...(input.payload !== undefined && input.payload !== null
          ? { payload_json: input.payload }
          : {}),
        ...(input.proofUrl ? { proof_url: input.proofUrl } : {}),
      },
    });

    if (claimed.count !== 1) {
      // Already paid: replayed webhook. Return the current row, post nothing.
      const current = await tx.payment_intents.findUniqueOrThrow({ where: { id: intent.id } });
      return { intent: current, replayed: true };
    }

    const order = await tx.orders.findUnique({ where: { id: intent.order_id } });
    if (!order) notFound('Order not found');

    const amount = money(intent.amount);

    await postLedger(tx, {
      refType: 'payment_intent',
      refId: intent.id,
      lines: orderPostings.prepaidReceived({
        customerId: order.customer_id,
        amount,
      }),
      note: `Prepaid ${reference} (${intent.provider})`,
    });

    const paidAgg = await tx.payment_intents.aggregate({
      where: { order_id: order.id, status: 'paid' },
      _sum: { amount: true },
    });
    const paidTotal = money(paidAgg._sum.amount ?? 0);
    const fullyPaid = paidTotal.gte(money(order.total_price));

    const nextPaymentStatus = fullyPaid ? 'paid' : order.payment_status;

    if (fullyPaid && order.payment_status !== 'paid') {
      await tx.orders.update({
        where: { id: order.id },
        data: { payment_status: 'paid', updated_at: new Date() },
      });

      await tx.order_status_history.create({
        data: {
          order_id: order.id,
          field: 'payment_status',
          from_value: order.payment_status,
          to_value: 'paid',
          actor_type: 'system',
          actor_id: null,
          reason: `Fully prepaid via ${intent.provider} (${reference})`,
        },
      });
    }

    const updated = await tx.payment_intents.findUniqueOrThrow({ where: { id: intent.id } });

    return {
      intent: updated,
      replayed: false,
      order: {
        id: order.id,
        payment_status: nextPaymentStatus,
        paid_total: paidTotal.toFixed(2),
        fully_paid: fullyPaid,
      },
    };
  });
}

export async function markIntentFailed(reference: string, reason?: string | null, expectedProvider?: PaymentProvider) {
  const intent = await prisma.payment_intents.findUnique({ where: { reference } });
  if (!intent) notFound(`Payment intent ${reference} not found`);
  if (expectedProvider && intent.provider !== expectedProvider) {
    conflict(`Payment provider mismatch for intent ${reference}`);
  }
  if (intent.status === 'paid') conflict('A paid intent cannot be marked as failed');

  return prisma.payment_intents.update({
    where: { id: intent.id },
    data: {
      status: 'failed',
      ...(reason
        ? {
            payload_json: {
              ...(intent.payload_json && typeof intent.payload_json === 'object'
                ? (intent.payload_json as Record<string, unknown>)
                : {}),
              failure_reason: reason,
            } as Prisma.InputJsonValue,
          }
        : {}),
    },
  });
}

/** Returns the account whose balance a refund would come out of. */
export function refundAccountFor(input: { refundSource: 'agent' | 'cash'; agentId?: bigint | null }) {
  return input.refundSource === 'agent' && input.agentId
    ? accounts.agentCash(input.agentId)
    : accounts.cash;
}

// ── Webhook signature ────────────────────────────────────────────────────────

export function signWebhookPayload(rawBody: Buffer | string, secret: string): string {
  return createHmac('sha256', secret).update(rawBody).digest('hex');
}

/** Accepts either the raw hex digest or the common `sha256=<hex>` header shape. */
export function verifyWebhookSignature(
  rawBody: Buffer | string,
  signature: string | undefined,
  secret: string,
): boolean {
  if (!signature) return false;
  const provided = signature.trim().replace(/^sha256=/i, '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(provided)) return false;

  const expected = signWebhookPayload(rawBody, secret);
  const a = Buffer.from(provided, 'hex');
  const b = Buffer.from(expected, 'hex');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function parseMoneyOrZero(value: unknown) {
  const parsed = parseMoneyInput(value);
  if (!parsed || isNegative(parsed)) badRequest(`Invalid payment amount: ${String(value)}`);
  return parsed;
}

import { randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma, transaction } from '../../../core/database/index.js';
import { badRequest, conflict, notFound } from '../../../core/http/route-utils.js';
import {
  addMoney,
  isNegative,
  money,
  moneyToString,
  multiplyMoney,
  parseMoneyInput,
  roundMoney,
  subtractMoney,
  ZERO,
  type Money,
} from '../../../core/utils/money.js';
import { normalizePhone } from '../../../core/utils/phone.js';
import {
  assertTransition,
  BLOCKING_SUPPLIER_STATUSES,
  STOCK_HOLDING_STATUSES,
  type OrderSource,
  type OrderStatus,
  type PaymentMethod,
  type SupplierStatus,
} from '../constants/order-state.js';
import { commitSale, receiveStock, releaseStock, reserveStock } from '../../inventory/services/stock.service.js';
import { accounts, orderPostings, postLedger } from '../../finance/services/ledger.service.js';
import { queueCustomerStatusMessage } from '../../notifications/services/customer-messages.service.js';
import { notify } from '../../notifications/services/notifications.service.js';

export type Actor = { type: 'admin' | 'system' | 'agent'; id?: bigint | null };

const ORDER_INCLUDE = {
  customers: true,
  order_items: { include: { product_variants: { include: { products: true } } } },
  invoices: true,
  deliveries: { include: { delivery_agents: true } },
  supplier_confirmations: { orderBy: { requested_at: 'desc' as const } },
  status_history: { orderBy: { created_at: 'asc' as const } },
} satisfies Prisma.ordersInclude;

export type CreateOrderInput = {
  customer: { id?: number; phone?: string; name?: string };
  source?: OrderSource;
  group_id?: number | null;
  payment_method?: PaymentMethod;
  shipping_fee?: string | number | null;
  discount?: string | number | null;
  address?: string | null;
  note?: string | null;
  idempotency_key?: string | null;
  items: Array<{ variant_id: number; quantity: number; unit_price?: string | number | null }>;
};

function parseMoneyOr(value: unknown, fallback: Money = ZERO): Money {
  if (value === null || value === undefined || value === '') return fallback;
  const parsed = parseMoneyInput(value);
  if (!parsed) badRequest(`Invalid money value: ${String(value)}`);
  return parsed;
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

async function recordHistory(
  tx: Prisma.TransactionClient,
  input: {
    orderId: number;
    field: 'status' | 'payment_status' | 'supplier_status';
    from: string | null;
    to: string;
    actor: Actor;
    reason?: string;
  },
) {
  await tx.order_status_history.create({
    data: {
      order_id: input.orderId,
      field: input.field,
      from_value: input.from,
      to_value: input.to,
      actor_type: input.actor.type,
      actor_id: input.actor.id ?? null,
      reason: input.reason,
    },
  });

  if (input.field === 'status') {
    await queueCustomerStatusMessage(tx, { orderId: input.orderId, status: input.to });
  }
}

async function resolveCustomer(
  tx: Prisma.TransactionClient,
  input: CreateOrderInput['customer'],
  address?: string | null,
) {
  if (input.id) {
    const existing = await tx.customers.findUnique({ where: { id: input.id } });
    if (!existing) badRequest('Customer does not exist');
    return existing;
  }

  if (!input.phone) badRequest('A customer phone number is required to create a new customer');

  const phone = normalizePhone(input.phone);
  const existing = await tx.customers.findUnique({ where: { phone } });

  if (existing) {
    if (address && !existing.address) {
      return tx.customers.update({ where: { id: existing.id }, data: { address } });
    }
    return existing;
  }

  return tx.customers.create({
    data: {
      name: input.name?.trim() || 'عميل واتساب',
      phone,
      source: 'whatsapp',
      address: address ?? null,
    },
  });
}

export async function createOrder(input: CreateOrderInput, actor: Actor) {
  if (!input.items?.length) badRequest('Order must contain at least one item');

  const key = input.idempotency_key?.trim() || null;
  if (key) {
    const existing = await prisma.orders.findUnique({
      where: { idempotency_key: key },
      include: ORDER_INCLUDE,
    });
    if (existing) return { order: existing, supplierId: null, replayed: true };
  }

  try {
    return await createOrderTransaction(input, actor, key);
  } catch (error) {
    // Two requests with the same key racing each other: the unique index wins.
    if (key && isUniqueViolation(error)) {
      const existing = await prisma.orders.findUnique({
        where: { idempotency_key: key },
        include: ORDER_INCLUDE,
      });
      if (existing) return { order: existing, supplierId: null, replayed: true };
    }
    throw error;
  }
}

async function createOrderTransaction(input: CreateOrderInput, actor: Actor, key: string | null) {
  return transaction(async (tx) => {
    const customer = await resolveCustomer(tx, input.customer, input.address ?? null);

    let subtotal: Money = ZERO;
    let costTotal: Money = ZERO;
    let totalQuantity = 0;
    let firstProductId: number | null = null;
    let needsSupplier = false;
    let supplierId: bigint | null = null;

    const lines: Array<{
      variant_id: number;
      quantity: number;
      unit_price: Money;
      unit_cost: Money;
      discount: Money;
      product_id: number;
    }> = [];

    for (const item of input.items) {
      if (!Number.isInteger(item.quantity) || item.quantity < 1) {
        badRequest('Item quantity must be a positive integer');
      }

      const variant = await tx.product_variants.findUnique({
        where: { id: item.variant_id },
        include: { products: true },
      });
      if (!variant) badRequest(`Variant ${item.variant_id} does not exist`);
      if (!variant.is_active) badRequest(`Variant ${item.variant_id} is inactive`);

      const unitPrice =
        parseMoneyOr(item.unit_price, money(variant.sell_price ?? variant.products.sell_price));
      const unitCost = money(variant.buy_price ?? variant.products.buy_price);

      if (variant.products.availability_mode === 'supplier') {
        needsSupplier = true;
        if (!variant.products.supplier_id) {
          badRequest(`Product "${variant.products.name}" is supplier-sourced but has no supplier`);
        }
        supplierId = supplierId ?? variant.products.supplier_id;
      }

      subtotal = addMoney(subtotal, multiplyMoney(unitPrice, item.quantity));
      costTotal = addMoney(costTotal, multiplyMoney(unitCost, item.quantity));
      totalQuantity += item.quantity;
      firstProductId = firstProductId ?? variant.product_id;

      lines.push({
        variant_id: variant.id,
        quantity: item.quantity,
        unit_price: roundMoney(unitPrice),
        unit_cost: roundMoney(unitCost),
        discount: ZERO,
        product_id: variant.product_id,
      });
    }

    const shippingFee = parseMoneyOr(input.shipping_fee, ZERO);
    const discount = parseMoneyOr(input.discount, ZERO);
    if (isNegative(shippingFee) || isNegative(discount)) badRequest('Amounts cannot be negative');
    if (discount.gt(subtotal)) badRequest('Discount cannot exceed subtotal');

    const total = roundMoney(subtractMoney(addMoney(subtotal, shippingFee), discount));
    if (total.lte(ZERO)) badRequest('Order total must be greater than zero');

    const initialStatus: OrderStatus = needsSupplier ? 'awaiting_supplier' : 'awaiting_admin';
    const supplierStatus: SupplierStatus = needsSupplier ? 'pending' : 'not_required';

    const created = await tx.orders.create({
      data: {
        // legacy NOT NULL bridge: the first item mirrors the old single-product model
        customer_id: customer.id,
        product_id: firstProductId ?? 0,
        quantity: totalQuantity,
        total_price: total,
        status: initialStatus,
        source: input.source ?? 'manual',
        group_id: input.group_id ?? null,
        payment_method: input.payment_method ?? 'cod',
        payment_status: 'unpaid',
        supplier_status: supplierStatus,
        idempotency_key: key,
        subtotal: roundMoney(subtotal),
        shipping_fee: roundMoney(shippingFee),
        discount: roundMoney(discount),
        cost_total: roundMoney(costTotal),
        address_snapshot: {
          address: input.address ?? customer.address ?? null,
          note: input.note ?? null,
          phone: customer.phone,
        },
        order_items: {
          create: lines.map((line) => ({
            variant_id: line.variant_id,
            quantity: line.quantity,
            unit_price: line.unit_price,
            unit_cost: line.unit_cost,
            discount: line.discount,
          })),
        },
      },
    });

    const orderNumber = `BGZ-${created.id.toString().padStart(6, '0')}`;
    const order = await tx.orders.update({
      where: { id: created.id },
      data: { order_number: orderNumber },
      include: ORDER_INCLUDE,
    });

    await recordHistory(tx, {
      orderId: order.id,
      field: 'status',
      from: null,
      to: initialStatus,
      actor,
    });
    await recordHistory(tx, {
      orderId: order.id,
      field: 'supplier_status',
      from: null,
      to: supplierStatus,
      actor,
    });

    await notify(
      {
        type: 'order_created',
        title: `طلب جديد ${orderNumber}`,
        body: `${customer.name} · ${totalQuantity} قطعة · ${moneyToString(total)} ج.م`,
        refType: 'order',
        refId: order.id,
      },
      tx,
    );

    return { order, supplierId, replayed: false };
  });
}

export async function getOrder(id: number) {
  const order = await prisma.orders.findUnique({ where: { id }, include: ORDER_INCLUDE });
  if (!order) notFound('Order not found');
  return order;
}

export async function listOrders(query: {
  page: number;
  limit: number;
  status?: string;
  payment_status?: string;
  supplier_status?: string;
  q?: string;
  sortDir: 'asc' | 'desc';
}) {
  const where: Prisma.ordersWhereInput = {
    ...(query.status ? { status: query.status } : {}),
    ...(query.payment_status ? { payment_status: query.payment_status } : {}),
    ...(query.supplier_status ? { supplier_status: query.supplier_status } : {}),
    ...(query.q
      ? {
          OR: [
            { order_number: { contains: query.q } },
            { customers: { phone: { contains: query.q } } },
            { customers: { name: { contains: query.q } } },
          ],
        }
      : {}),
  };

  const [items, total] = await prisma.$transaction([
    prisma.orders.findMany({
      where,
      include: {
        customers: true,
        order_items: { include: { product_variants: true } },
        deliveries: true,
      },
      orderBy: { id: query.sortDir },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.orders.count({ where }),
  ]);

  return { items, total, page: query.page, limit: query.limit };
}

export async function requestSupplierConfirmation(orderId: number, actor: Actor) {
  return transaction(async (tx) => {
    const order = await tx.orders.findUnique({
      where: { id: orderId },
      include: { order_items: { include: { product_variants: { include: { products: true } } } } },
    });
    if (!order) notFound('Order not found');

    const supplier = order.order_items
      .map((item) => item.product_variants?.products?.supplier_id)
      .find((id): id is bigint => Boolean(id));

    if (!supplier) badRequest('No supplier is linked to any item in this order');

    const status = order.status as OrderStatus;
    if (!['draft', 'needs_info', 'awaiting_supplier', 'awaiting_admin'].includes(status)) {
      conflict(`Cannot request supplier confirmation for an order in status "${status}"`);
    }

    const token = randomBytes(16).toString('hex');
    const confirmation = await tx.supplier_confirmations.create({
      data: {
        order_id: order.id,
        supplier_id: supplier,
        channel: 'whatsapp',
        token,
      },
    });

    if (status !== 'awaiting_supplier') {
      assertTransition(status, 'awaiting_supplier');
      await tx.orders.update({
        where: { id: order.id },
        data: { status: 'awaiting_supplier', supplier_status: 'pending' },
      });
      await recordHistory(tx, {
        orderId: order.id,
        field: 'status',
        from: status,
        to: 'awaiting_supplier',
        actor,
      });
      await recordHistory(tx, {
        orderId: order.id,
        field: 'supplier_status',
        from: order.supplier_status,
        to: 'pending',
        actor,
      });
    } else {
      await tx.orders.update({
        where: { id: order.id },
        data: { supplier_status: 'pending' },
      });
    }

    // TODO(whatsapp-engine): hand the token + product summary to the outbound queue.
    // The token is returned so the admin UI can send the request manually until the
    // Baileys worker is live.
    return { confirmation, token };
  });
}

export async function recordSupplierResponse(
  orderId: number,
  input: {
    response: SupplierStatus;
    confirmed_price?: string | number | null;
    confirmed_qty?: number | null;
    raw_reply?: string | null;
  },
  actor: Actor,
) {
  const allowed: SupplierStatus[] = [
    'available',
    'available_low_qty',
    'unavailable',
    'price_changed',
    'timeout',
  ];
  if (!allowed.includes(input.response)) badRequest('Invalid supplier response');

  return transaction(async (tx) => {
    const order = await tx.orders.findUnique({ where: { id: orderId } });
    if (!order) notFound('Order not found');

    const pending = await tx.supplier_confirmations.findFirst({
      where: { order_id: orderId, response: null },
      orderBy: { requested_at: 'desc' },
    });
    if (!pending) conflict('No pending supplier confirmation for this order');

    const confirmedPrice = parseMoneyInput(input.confirmed_price ?? null);

    await tx.supplier_confirmations.update({
      where: { id: pending.id },
      data: {
        response: input.response,
        responded_at: new Date(),
        confirmed_price: confirmedPrice,
        confirmed_qty: input.confirmed_qty ?? null,
        raw_reply: input.raw_reply ?? null,
      },
    });

    // Price changes are never applied silently — they surface in the Operations Center.
    const status = order.status as OrderStatus;
    const nextStatus: OrderStatus =
      status === 'awaiting_admin' ? 'awaiting_admin' : 'awaiting_admin';

    if (status !== nextStatus) assertTransition(status, nextStatus);

    const claimed = await tx.orders.updateMany({
      where: { id: orderId, status },
      data: {
        status: nextStatus,
        supplier_status: input.response,
        updated_at: new Date(),
      },
    });
    if (claimed.count !== 1) {
      conflict('Order status changed while recording the supplier response');
    }

    await recordHistory(tx, {
      orderId,
      field: 'status',
      from: status,
      to: nextStatus,
      actor,
    });
    await recordHistory(tx, {
      orderId,
      field: 'supplier_status',
      from: order.supplier_status,
      to: input.response,
      actor,
      reason: input.raw_reply ?? undefined,
    });

    if (input.response === 'unavailable' || input.response === 'price_changed') {
      await notify(
        {
          type: input.response === 'unavailable' ? 'supplier_unavailable' : 'system',
          title: `المورد رد على ${order.order_number ?? order.id}`,
          body:
            input.response === 'unavailable'
              ? 'المنتج غير متوفر لدى المورد'
              : `السعر اتغير${confirmedPrice ? ` إلى ${moneyToString(confirmedPrice)} ج.م` : ''}`,
          refType: 'order',
          refId: order.id,
        },
        tx,
      );
    }

    return tx.orders.findUnique({ where: { id: orderId }, include: ORDER_INCLUDE });
  });
}

export async function approveOrder(
  orderId: number,
  actor: Actor,
  options: { markPrepaidAsPaid?: boolean } = {},
) {
  return transaction(async (tx) => {
    const order = await tx.orders.findUnique({
      where: { id: orderId },
      include: {
        order_items: { include: { product_variants: { include: { products: true } } } },
        customers: true,
      },
    });
    if (!order) notFound('Order not found');

    const status = order.status as OrderStatus;
    if (status !== 'awaiting_admin') {
      conflict(`Order must be in "awaiting_admin" to be approved (current: "${status}")`);
    }

    if (BLOCKING_SUPPLIER_STATUSES.includes(order.supplier_status as SupplierStatus)) {
      conflict(
        `Order cannot be approved while supplier status is "${order.supplier_status}"`,
      );
    }

    if (!order.order_items.length) badRequest('Order has no items');

    const total = money(order.total_price);
    if (total.lte(ZERO)) badRequest('Order total must be greater than zero');

    const paymentStatus =
      order.payment_method === 'prepaid' && options.markPrepaidAsPaid
        ? 'paid'
        : order.payment_status;

    // Compare-and-set first: two concurrent approvals must not reserve twice.
    const claimed = await tx.orders.updateMany({
      where: { id: order.id, status: 'awaiting_admin' },
      data: {
        status: 'confirmed',
        approved_by: actor.id ?? null,
        approved_at: new Date(),
        payment_status: paymentStatus,
        updated_at: new Date(),
      },
    });
    if (claimed.count !== 1) {
      conflict('Order was already processed by another request');
    }

    let supplierId: bigint | null = null;

    for (const item of order.order_items) {
      const product = item.product_variants.products;
      const available =
        item.product_variants.stock_qty - item.product_variants.reserved_qty;

      if (product.availability_mode === 'stock') {
        await reserveStock(tx, {
          variantId: item.variant_id,
          quantity: item.quantity,
          refId: BigInt(order.id),
          actor,
        });
      } else if (available >= item.quantity) {
        // Supplier-sourced but physically available: hold it so it is not sold twice.
        await reserveStock(tx, {
          variantId: item.variant_id,
          quantity: item.quantity,
          refId: BigInt(order.id),
          actor,
        });
      }

      if (product.availability_mode === 'supplier' && product.supplier_id) {
        supplierId = supplierId ?? product.supplier_id;
      }
    }

    await postLedger(tx, {
      refType: 'order',
      refId: BigInt(order.id),
      lines: orderPostings.approved({
        customerId: order.customer_id,
        total,
        cost: money(order.cost_total),
        supplierId,
      }),
      note: `Order ${order.order_number ?? order.id} approved`,
    });

    await recordHistory(tx, {
      orderId: order.id,
      field: 'status',
      from: status,
      to: 'confirmed',
      actor,
    });

    return tx.orders.findUnique({ where: { id: order.id }, include: ORDER_INCLUDE });
  });
}

export async function cancelOrder(orderId: number, reason: string, actor: Actor) {
  if (!reason?.trim()) badRequest('Cancellation reason is required');

  return transaction(async (tx) => {
    const order = await tx.orders.findUnique({
      where: { id: orderId },
      include: { order_items: true },
    });
    if (!order) notFound('Order not found');

    const status = order.status as OrderStatus;
    if (status === 'cancelled') conflict('Order is already cancelled');
    if (status === 'returned') conflict('Returned orders cannot be cancelled');
    if (status === 'delivered') {
      conflict('Delivered orders must go through the returns flow, not cancellation');
    }

    const holding = STOCK_HOLDING_STATUSES.includes(status);

    // Compare-and-set: a cancellation racing a delivery must lose cleanly.
    const claimed = await tx.orders.updateMany({
      where: { id: order.id, status },
      data: { status: 'cancelled', updated_at: new Date() },
    });
    if (claimed.count !== 1) {
      conflict('Order status changed while cancelling — reload and try again');
    }

    if (holding) {
      for (const item of order.order_items) {
        await releaseStock(tx, {
          variantId: item.variant_id,
          quantity: item.quantity,
          refId: BigInt(order.id),
          actor,
          note: `Order cancelled: ${reason.trim()}`,
        });
      }

      await postLedger(tx, {
        refType: 'order',
        refId: BigInt(order.id),
        lines: orderPostings.reversed({
          customerId: order.customer_id,
          total: money(order.total_price),
          cost: money(order.cost_total),
          supplierId: null,
        }),
        note: `Order ${order.order_number ?? order.id} cancelled`,
      });
    }

    await recordHistory(tx, {
      orderId: order.id,
      field: 'status',
      from: status,
      to: 'cancelled',
      actor,
      reason: reason.trim(),
    });

    return tx.orders.findUnique({ where: { id: order.id }, include: ORDER_INCLUDE });
  });
}

/** Admin-driven operational transitions (preparing / ready / needs_info). */
export async function advanceStatus(
  orderId: number,
  nextStatus: OrderStatus,
  actor: Actor,
  reason?: string,
) {
  const selfManaged: OrderStatus[] = [
    'confirmed',
    'delivered',
    'cancelled',
    'returned',
    'out_for_delivery',
  ];
  if (selfManaged.includes(nextStatus)) {
    conflict(
      `Status "${nextStatus}" has a dedicated endpoint and cannot be set through this route`,
    );
  }

  return transaction(async (tx) => {
    const order = await tx.orders.findUnique({
      where: { id: orderId },
      include: { deliveries: true },
    });
    if (!order) notFound('Order not found');

    const current = order.status as OrderStatus;
    if (current === nextStatus) return order;

    assertTransition(current, nextStatus);

    const claimed = await tx.orders.updateMany({
      where: { id: orderId, status: current },
      data: { status: nextStatus, updated_at: new Date() },
    });
    if (claimed.count !== 1) {
      conflict('Order status changed while updating — reload and try again');
    }

    await recordHistory(tx, {
      orderId,
      field: 'status',
      from: current,
      to: nextStatus,
      actor,
      reason,
    });

    return tx.orders.findUnique({ where: { id: orderId }, include: ORDER_INCLUDE });
  });
}

export async function assignAgent(orderId: number, agentId: bigint, actor: Actor) {  return transaction(async (tx) => {
    const order = await tx.orders.findUnique({ where: { id: orderId } });
    if (!order) notFound('Order not found');

    const status = order.status as OrderStatus;
    if (status !== 'ready') {
      conflict(`Order must be "ready" before assigning a delivery agent (current: "${status}")`);
    }

    const agent = await tx.delivery_agents.findUnique({ where: { user_id: agentId } });
    if (!agent || !agent.is_active) badRequest('Delivery agent not found or inactive');

    const delivery = await tx.deliveries.upsert({
      where: { order_id: orderId },
      update: { agent_id: agentId, status: 'assigned', failure_reason: null },
      create: { order_id: orderId, agent_id: agentId },
    });

    await tx.order_status_history.create({
      data: {
        order_id: orderId,
        field: 'delivery_agent',
        from_value: null,
        to_value: agentId.toString(),
        actor_type: actor.type,
        actor_id: actor.id ?? null,
      },
    });

    return delivery;
  });
}

/** Hand the parcel to the agent: order leaves the warehouse. */
export async function markPickedUp(orderId: number, agentId: bigint, actor: Actor) {
  return transaction(async (tx) => {
    const order = await tx.orders.findUnique({
      where: { id: orderId },
      include: { deliveries: true },
    });
    if (!order) notFound('Order not found');
    if (!order.deliveries) badRequest('Order has no delivery assigned');
    if (order.deliveries.agent_id !== agentId) conflict('Order is assigned to another agent');

    const status = order.status as OrderStatus;
    if (status === 'out_for_delivery') {
      return tx.orders.findUnique({ where: { id: orderId }, include: ORDER_INCLUDE });
    }
    if (status !== 'ready') {
      conflict(`Order cannot be dispatched from status "${status}"`);
    }

    assertTransition(status, 'out_for_delivery');

    const claimed = await tx.orders.updateMany({
      where: { id: orderId, status: 'ready' },
      data: { status: 'out_for_delivery', updated_at: new Date() },
    });
    if (claimed.count !== 1) {
      conflict('Order status changed while dispatching — reload and try again');
    }

    await tx.deliveries.update({
      where: { order_id: orderId },
      data: { status: 'picked_up' },
    });

    await recordHistory(tx, {
      orderId,
      field: 'status',
      from: status,
      to: 'out_for_delivery',
      actor,
      reason: 'Picked up by delivery agent',
    });

    return tx.orders.findUnique({ where: { id: orderId }, include: ORDER_INCLUDE });
  });
}

export async function deliverOrder(
  orderId: number,
  agentId: bigint,
  input: { collected_amount?: string | number | null; proof_url?: string | null },
  actor: Actor,
) {
  return transaction(async (tx) => {
    const order = await tx.orders.findUnique({
      where: { id: orderId },
      include: { order_items: true, deliveries: true },
    });
    if (!order) notFound('Order not found');
    if (!order.deliveries) badRequest('Order has no delivery assigned');
    if (order.deliveries.agent_id !== agentId) conflict('Order is assigned to another agent');

    const status = order.status as OrderStatus;
    if (status === 'cancelled') conflict('Cannot deliver a cancelled order');
    if (status === 'delivered') conflict('Order is already delivered');
    if (status !== 'out_for_delivery' && status !== 'ready') {
      conflict(`Order cannot be delivered from status "${status}"`);
    }

    const total = money(order.total_price);
    const collected = parseMoneyOr(input.collected_amount, total);
    if (isNegative(collected)) badRequest('Collected amount cannot be negative');
    if (collected.gt(total)) {
      badRequest(`Collected amount ${collected.toFixed(2)} exceeds order total ${total.toFixed(2)}`);
    }

    const paymentStatus = collected.gte(total) ? 'paid' : 'cod_pending';

    // Claim the order before touching stock: double delivery must not sell twice.
    const claimed = await tx.orders.updateMany({
      where: { id: orderId, status: { in: ['out_for_delivery', 'ready'] } },
      data: { status: 'delivered', payment_status: paymentStatus, updated_at: new Date() },
    });
    if (claimed.count !== 1) {
      conflict('Order was already delivered or cancelled by another request');
    }

    for (const item of order.order_items) {
      await commitSale(tx, {
        variantId: item.variant_id,
        quantity: item.quantity,
        refId: BigInt(order.id),
        actor,
      });
    }

    await tx.deliveries.update({
      where: { order_id: orderId },
      data: {
        status: 'delivered',
        delivered_at: new Date(),
        collected_amount: roundMoney(collected),
        proof_url: input.proof_url ?? null,
      },
    });

    if (collected.gt(ZERO)) {
      await postLedger(tx, {
        refType: 'order',
        refId: BigInt(order.id),
        lines: orderPostings.collected({
          customerId: order.customer_id,
          agentId,
          amount: roundMoney(collected),
        }),
        note: `Collected on delivery by agent ${agentId}`,
      });
    }

    await recordHistory(tx, {
      orderId,
      field: 'status',
      from: status,
      to: 'delivered',
      actor,
      reason: `Collected ${collected.toFixed(2)} of ${total.toFixed(2)}`,
    });

    return tx.orders.findUnique({ where: { id: orderId }, include: ORDER_INCLUDE });
  });
}

export async function failDelivery(
  orderId: number,
  agentId: bigint,
  reason: string,
  actor: Actor,
) {
  if (!reason?.trim()) badRequest('Failure reason is required');

  return transaction(async (tx) => {
    const order = await tx.orders.findUnique({
      where: { id: orderId },
      include: { deliveries: true },
    });
    if (!order) notFound('Order not found');
    if (!order.deliveries) badRequest('Order has no delivery assigned');
    if (order.deliveries.agent_id !== agentId) conflict('Order is assigned to another agent');

    const status = order.status as OrderStatus;
    if (!['out_for_delivery', 'ready'].includes(status)) {
      conflict(`Cannot fail delivery from status "${status}"`);
    }

    await tx.deliveries.update({
      where: { order_id: orderId },
      data: { status: 'failed', failure_reason: reason.trim() },
    });

    await notify(
      {
        type: 'delivery_failed',
        title: `فشل توصيل ${order.order_number ?? order.id}`,
        body: reason.trim(),
        refType: 'order',
        refId: order.id,
      },
      tx,
    );

    if (status === 'out_for_delivery') {
      const claimed = await tx.orders.updateMany({
        where: { id: orderId, status: 'out_for_delivery' },
        data: { status: 'ready', updated_at: new Date() },
      });
      if (claimed.count !== 1) {
        conflict('Order status changed while reporting the failure — reload and try again');
      }
      await recordHistory(tx, {
        orderId,
        field: 'status',
        from: status,
        to: 'ready',
        actor,
        reason: `Delivery failed: ${reason.trim()}`,
      });
    }

    return tx.orders.findUnique({ where: { id: orderId }, include: ORDER_INCLUDE });
  });
}

export async function agentOrders(agentId: bigint, status?: string) {
  return prisma.deliveries.findMany({
    where: {
      agent_id: agentId,
      ...(status ? { status: status as never } : {}),
    },
    include: {
      orders: {
        include: {
          customers: true,
          order_items: { include: { product_variants: { include: { products: true } } } },
        },
      },
    },
    orderBy: { assigned_at: 'desc' },
  });
}

export type ReturnOrderInput = {
  reason: string;
  restock?: boolean;
  refund_amount?: string | number | null;
  /** Where the money physically goes back from: the courier's cash or the company cash. */
  refund_source?: 'agent' | 'cash';
};

/**
 * Full-order return (customer refuses the parcel or sends it back).
 *
 * Delivered orders are the only source: anything earlier is a cancellation, which
 * releases a reservation instead of restocking a sold unit.
 *
 * Steps, all in one transaction:
 *   1. delivered → returned (compare-and-set so a double return cannot restock twice)
 *   2. restock every item with a `return_in` movement (optional, e.g. damaged goods)
 *   3. reverse revenue for the refunded amount and reverse COGS when restocked
 *   4. write the `order_returns` audit row + status history
 */
export async function returnOrder(orderId: number, input: ReturnOrderInput, actor: Actor) {
  if (!input.reason?.trim()) badRequest('Return reason is required');

  return transaction(async (tx) => {
    const order = await tx.orders.findUnique({
      where: { id: orderId },
      include: {
        order_items: { include: { product_variants: { include: { products: true } } } },
        deliveries: true,
      },
    });
    if (!order) notFound('Order not found');

    const status = order.status as OrderStatus;
    if (status === 'returned') conflict('Order was already returned');
    if (status !== 'delivered') {
      conflict(`Only delivered orders can be returned (current status: "${status}")`);
    }

    const total = money(order.total_price);
    const collected =
      order.deliveries?.collected_amount != null ? money(order.deliveries.collected_amount) : ZERO;
    const refund = roundMoney(parseMoneyOr(input.refund_amount, collected));
    if (isNegative(refund)) badRequest('Refund amount cannot be negative');
    if (refund.gt(total)) {
      badRequest(`Refund amount ${refund.toFixed(2)} exceeds order total ${total.toFixed(2)}`);
    }

    const restock = input.restock ?? true;
    const refundSource: 'agent' | 'cash' =
      input.refund_source ?? (order.deliveries?.agent_id ? 'agent' : 'cash');

    assertTransition(status, 'returned');

    const claimed = await tx.orders.updateMany({
      where: { id: orderId, status: 'delivered' },
      data: {
        status: 'returned',
        payment_status: refund.gt(ZERO) ? 'refunded' : order.payment_status,
        updated_at: new Date(),
      },
    });
    if (claimed.count !== 1) {
      conflict('Order status changed while processing the return — reload and try again');
    }

    if (restock) {
      for (const item of order.order_items) {
        await restockReturnedItem(tx, {
          variantId: item.variant_id,
          quantity: item.quantity,
          orderId,
          actor,
        });
      }
    }

    const refundAccount =
      refundSource === 'agent' && order.deliveries
        ? accounts.agentCash(order.deliveries.agent_id)
        : accounts.cash;
    const cost = restock ? money(order.cost_total) : ZERO;

    // Reverse COGS into the account it originally came from: the supplier we owe
    // when the product was sourced, otherwise company cash.
    const supplierId =
      order.order_items
        .map((item) => item.product_variants?.products?.supplier_id ?? null)
        .find((id): id is bigint => id !== null) ?? null;
    const costAccount = supplierId ? accounts.supplier(supplierId) : accounts.cash;

    if (refund.gt(ZERO) || !cost.isZero()) {
      await postLedger(tx, {
        refType: 'order',
        refId: BigInt(order.id),
        lines: orderPostings.refunded({
          total: refund,
          cost,
          refundAccount,
          costAccount,
        }),
        note: `Order ${order.order_number ?? order.id} returned — ${input.reason.trim()}`,
      });
    }

    await tx.order_returns.create({
      data: {
        order_id: order.id,
        reason: input.reason.trim(),
        restocked: restock,
        refund_amount: refund,
        refund_source: refundSource,
        actor_type: actor.type,
        actor_id: actor.id ?? null,
      },
    });

    await notify(
      {
        type: 'order_returned',
        title: `مرتجع ${order.order_number ?? order.id}`,
        body: `${input.reason.trim()} · استرداد ${moneyToString(refund)} ج.م${
          restock ? ' · تم إرجاع المخزون' : ' · بدون إرجاع للمخزون'
        }`,
        refType: 'order',
        refId: order.id,
      },
      tx,
    );

    await recordHistory(tx, {
      orderId: order.id,
      field: 'status',
      from: status,
      to: 'returned',
      actor,
      reason: input.reason.trim(),
    });

    return tx.orders.findUnique({ where: { id: order.id }, include: ORDER_INCLUDE });
  });
}

export async function listOrderReturns(orderId: number) {
  return prisma.order_returns.findMany({
    where: { order_id: orderId },
    orderBy: { created_at: 'desc' },
  });
}

/** Internal helper for tests + future return flow. */
export async function restockReturnedItem(
  tx: Prisma.TransactionClient,
  input: { variantId: number; quantity: number; orderId: number; actor: Actor },
) {
  await receiveStock(tx, {
    variantId: input.variantId,
    quantity: input.quantity,
    refType: 'order',
    refId: BigInt(input.orderId),
    actor: input.actor,
    movement: 'return_in',
    note: 'Returned item restocked',
  });
}

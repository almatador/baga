import type { Prisma, stock_movement_type } from '@prisma/client';
import { badRequest, notFound } from '../../../core/http/route-utils.js';

type Tx = Prisma.TransactionClient;

export type StockActor = { type: 'admin' | 'system' | 'agent'; id?: bigint | null };

/**
 * Every stock change goes through this module and always writes a stock_movements row
 * inside the same transaction as the business operation.
 *
 * Row locking (`SELECT ... FOR UPDATE`) is used instead of read-then-write so two
 * concurrent approvals can never oversell the last unit.
 */
async function lockVariant(tx: Tx, variantId: number) {
  const rows = await tx.$queryRaw<
    Array<{ id: number; stock_qty: number; reserved_qty: number; is_active: boolean }>
  >`SELECT id, stock_qty, reserved_qty, is_active FROM product_variants WHERE id = ${variantId} FOR UPDATE`;

  const row = rows[0];
  if (!row) notFound(`Variant ${variantId} not found`);
  return row;
}

async function writeMovement(
  tx: Tx,
  input: {
    variantId: number;
    movement: stock_movement_type;
    quantity: number;
    qtyBefore: number;
    qtyAfter: number;
    refType?: string;
    refId?: bigint;
    actor: StockActor;
    note?: string;
  },
) {
  await tx.stock_movements.create({
    data: {
      variant_id: input.variantId,
      movement: input.movement,
      quantity: input.quantity,
      qty_before: input.qtyBefore,
      qty_after: input.qtyAfter,
      ref_type: input.refType,
      ref_id: input.refId,
      actor_type: input.actor.type,
      actor_id: input.actor.id ?? null,
      note: input.note,
    },
  });
}

/** available = stock - reserved (what can still be sold). */
export function availableQty(variant: { stock_qty: number; reserved_qty: number }): number {
  return variant.stock_qty - variant.reserved_qty;
}

export async function reserveStock(
  tx: Tx,
  input: { variantId: number; quantity: number; refId: bigint; actor: StockActor },
) {
  const variant = await lockVariant(tx, input.variantId);
  if (!variant.is_active) badRequest(`Variant ${input.variantId} is inactive`);

  const available = availableQty(variant);
  if (available < input.quantity) {
    badRequest(
      `Insufficient stock for variant ${input.variantId}: requested ${input.quantity}, available ${available}`,
    );
  }

  await tx.product_variants.update({
    where: { id: input.variantId },
    data: { reserved_qty: { increment: input.quantity } },
  });

  await writeMovement(tx, {
    variantId: input.variantId,
    movement: 'reserve',
    quantity: input.quantity,
    qtyBefore: available,
    qtyAfter: available - input.quantity,
    refType: 'order',
    refId: input.refId,
    actor: input.actor,
    note: 'Reserved on order approval (qty_before/after = available units)',
  });
}

export async function releaseStock(
  tx: Tx,
  input: { variantId: number; quantity: number; refId: bigint; actor: StockActor; note?: string },
) {
  const variant = await lockVariant(tx, input.variantId);
  const release = Math.min(input.quantity, variant.reserved_qty);
  if (release <= 0) return;

  await tx.product_variants.update({
    where: { id: input.variantId },
    data: { reserved_qty: { decrement: release } },
  });

  const available = availableQty(variant);
  await writeMovement(tx, {
    variantId: input.variantId,
    movement: 'release',
    quantity: release,
    qtyBefore: available,
    qtyAfter: available + release,
    refType: 'order',
    refId: input.refId,
    actor: input.actor,
    note: input.note ?? 'Reservation released (qty_before/after = available units)',
  });
}

/** Converts a reservation into an actual sale once the order is delivered. */
export async function commitSale(
  tx: Tx,
  input: { variantId: number; quantity: number; refId: bigint; actor: StockActor },
) {
  const variant = await lockVariant(tx, input.variantId);
  if (variant.stock_qty < input.quantity) {
    badRequest(`Cannot deliver: stock for variant ${input.variantId} is ${variant.stock_qty}`);
  }

  const before = variant.stock_qty;
  await tx.product_variants.update({
    where: { id: input.variantId },
    data: {
      stock_qty: { decrement: input.quantity },
      reserved_qty: { decrement: Math.min(input.quantity, variant.reserved_qty) },
    },
  });

  await writeMovement(tx, {
    variantId: input.variantId,
    movement: 'sale',
    quantity: -input.quantity,
    qtyBefore: before,
    qtyAfter: before - input.quantity,
    refType: 'order',
    refId: input.refId,
    actor: input.actor,
    note: 'Sold on delivery (qty_before/after = stock_qty)',
  });
}

export async function receiveStock(
  tx: Tx,
  input: {
    variantId: number;
    quantity: number;
    refType?: string;
    refId?: bigint;
    actor: StockActor;
    note?: string;
    movement?: 'purchase' | 'return_in';
  },
) {
  const variant = await lockVariant(tx, input.variantId);
  const before = variant.stock_qty;

  await tx.product_variants.update({
    where: { id: input.variantId },
    data: { stock_qty: { increment: input.quantity } },
  });

  await writeMovement(tx, {
    variantId: input.variantId,
    movement: input.movement ?? 'purchase',
    quantity: input.quantity,
    qtyBefore: before,
    qtyAfter: before + input.quantity,
    refType: input.refType,
    refId: input.refId,
    actor: input.actor,
    note: input.note,
  });
}

export async function adjustStock(
  tx: Tx,
  input: {
    variantId: number;
    delta?: number;
    absolute?: number;
    actor: StockActor;
    note: string;
    movement?: 'adjust' | 'damage';
  },
) {
  const variant = await lockVariant(tx, input.variantId);
  const before = variant.stock_qty;
  const after = input.absolute !== undefined ? input.absolute : before + (input.delta ?? 0);

  if (after < 0) badRequest('Stock quantity cannot be negative');
  if (after < variant.reserved_qty) {
    badRequest(
      `Cannot set stock to ${after}: ${variant.reserved_qty} units are reserved by open orders`,
    );
  }

  await tx.product_variants.update({
    where: { id: input.variantId },
    data: { stock_qty: after },
  });

  await writeMovement(tx, {
    variantId: input.variantId,
    movement: input.movement ?? 'adjust',
    quantity: after - before,
    qtyBefore: before,
    qtyAfter: after,
    actor: input.actor,
    note: input.note,
  });
}

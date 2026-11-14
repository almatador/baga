import { AppError } from '../../../core/errors/app-error.js';

/**
 * Order lifecycle.
 *
 * Four orthogonal dimensions — never collapse them into one enum:
 *   status          → lifecycle (this file)
 *   payment_status  → money
 *   supplier_status → availability confirmation
 *   deliveries.status → physical delivery
 */
export const ORDER_STATUS = [
  'draft',
  'needs_info',
  'awaiting_supplier',
  'awaiting_admin',
  'confirmed',
  'preparing',
  'ready',
  'out_for_delivery',
  'delivered',
  'cancelled',
  'returned',
] as const;

export type OrderStatus = (typeof ORDER_STATUS)[number];

export const ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  draft: ['needs_info', 'awaiting_supplier', 'awaiting_admin', 'cancelled'],
  needs_info: ['awaiting_supplier', 'awaiting_admin', 'cancelled'],
  awaiting_supplier: ['awaiting_admin', 'cancelled'],
  awaiting_admin: ['confirmed', 'cancelled'],
  confirmed: ['preparing', 'cancelled'],
  preparing: ['ready', 'cancelled'],
  ready: ['out_for_delivery', 'cancelled'],
  out_for_delivery: ['delivered', 'ready', 'cancelled'],
  delivered: ['returned'],
  cancelled: [],
  returned: [],
} as const;

/** Statuses where the order is still editable by the admin. */
export const EDITABLE_STATUSES: readonly OrderStatus[] = [
  'draft',
  'needs_info',
  'awaiting_supplier',
  'awaiting_admin',
];

/** Statuses that hold reserved stock and require a release on cancellation. */
export const STOCK_HOLDING_STATUSES: readonly OrderStatus[] = [
  'confirmed',
  'preparing',
  'ready',
  'out_for_delivery',
];

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_TRANSITIONS[from].includes(to);
}

export function assertTransition(from: OrderStatus, to: OrderStatus): void {
  if (!canTransition(from, to)) {
    throw new AppError(
      `Cannot change order status from "${from}" to "${to}"`,
      409,
      'INVALID_STATUS_TRANSITION',
      { from, to, allowed: ORDER_TRANSITIONS[from] },
    );
  }
}

export const PAYMENT_STATUS = [
  'unpaid',
  'cod_pending',
  'paid',
  'refunded',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUS)[number];

export const SUPPLIER_STATUS = [
  'not_required',
  'pending',
  'available',
  'available_low_qty',
  'unavailable',
  'price_changed',
  'timeout',
] as const;
export type SupplierStatus = (typeof SUPPLIER_STATUS)[number];

/** Orders in these supplier states must not be approved. */
export const BLOCKING_SUPPLIER_STATUSES: readonly SupplierStatus[] = [
  'pending',
  'unavailable',
  'price_changed',
  'timeout',
];

export const ORDER_SOURCE = ['group', 'dm', 'manual'] as const;
export type OrderSource = (typeof ORDER_SOURCE)[number];

export const PAYMENT_METHOD = ['cod', 'prepaid'] as const;
export type PaymentMethod = (typeof PAYMENT_METHOD)[number];

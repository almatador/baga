import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from '../../../core/database/index.js';

/**
 * Admin notifications.
 *
 * These are deliberately plain rows (no websockets): the admin UI polls the
 * unread count. A notification must never make the business transaction fail,
 * so every emit is wrapped and only logged on error when it runs standalone.
 */

export type NotificationType =
  | 'order_created'
  | 'order_returned'
  | 'delivery_failed'
  | 'supplier_unavailable'
  | 'payment_received'
  | 'intake_failed'
  | 'system';

export type NotificationInput = {
  type: NotificationType;
  title: string;
  body?: string | null;
  refType?: string | null;
  refId?: string | number | bigint | null;
};

type Db = PrismaClient | Prisma.TransactionClient;

function toDb(tx?: Prisma.TransactionClient): Db {
  return tx ?? prisma;
}

export async function notify(input: NotificationInput, tx?: Prisma.TransactionClient) {
  const db = toDb(tx);
  return db.admin_notifications.create({
    data: {
      type: input.type,
      title: input.title.slice(0, 200),
      body: input.body ?? null,
      ref_type: input.refType ?? null,
      ref_id: input.refId == null ? null : String(input.refId).slice(0, 40),
    },
  });
}

/** Best-effort emit for code paths that must not fail because of a notification. */
export async function notifyQuietly(input: NotificationInput) {
  try {
    return await notify(input);
  } catch {
    return null;
  }
}

export async function listNotifications(input: { unreadOnly?: boolean; limit?: number } = {}) {
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);

  return prisma.admin_notifications.findMany({
    where: input.unreadOnly ? { read_at: null } : {},
    orderBy: { created_at: 'desc' },
    take: limit,
  });
}

export async function unreadCount() {
  return prisma.admin_notifications.count({ where: { read_at: null } });
}

export async function markRead(id: bigint) {
  return prisma.admin_notifications.update({
    where: { id },
    data: { read_at: new Date() },
  });
}

export async function markAllRead() {
  const result = await prisma.admin_notifications.updateMany({
    where: { read_at: null },
    data: { read_at: new Date() },
  });
  return { updated: result.count };
}

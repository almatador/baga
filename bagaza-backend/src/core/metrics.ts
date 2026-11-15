import type { FastifyInstance } from 'fastify';
import { env } from '../core/config/env.js';
import { prisma } from '../core/database/index.js';

/**
 * Prometheus text exposition.
 *
 * Kept dependency-free on purpose: the numbers that matter for this shop are
 * simple counts, and a scraping endpoint must never be able to take the API down.
 */
export async function registerMetricsRoutes(app: FastifyInstance) {
  app.get('/metrics', async (request, reply) => {
    if (env.METRICS_TOKEN) {
      const header = request.headers.authorization ?? '';
      if (header !== `Bearer ${env.METRICS_TOKEN}`) {
        return reply.status(401).send({ success: false, error: { code: 'UNAUTHORIZED' } });
      }
    }

    const [
      ordersTotal,
      ordersByStatus,
      unreadNotifications,
      queuedJobs,
      failedDeliveries,
      unprocessedEvents,
      pendingIntents,
    ] = await Promise.all([
      prisma.orders.count(),
      prisma.orders.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.admin_notifications.count({ where: { read_at: null } }),
      prisma.distribution_jobs.count({ where: { status: 'queued' } }),
      prisma.deliveries.count({ where: { status: 'failed' } }),
      prisma.whatsapp_events.count({ where: { processed_at: null } }),
      prisma.payment_intents.count({ where: { status: 'pending' } }),
    ]);

    const lines: string[] = [
      '# HELP bagaza_orders_total Total orders ever created.',
      '# TYPE bagaza_orders_total gauge',
      `bagaza_orders_total ${ordersTotal}`,
      '# HELP bagaza_orders_by_status Orders grouped by lifecycle status.',
      '# TYPE bagaza_orders_by_status gauge',
    ];

    for (const row of ordersByStatus) {
      lines.push(`bagaza_orders_by_status{status="${row.status}"} ${row._count._all}`);
    }

    lines.push(
      '# HELP bagaza_admin_notifications_unread Unread admin notifications.',
      '# TYPE bagaza_admin_notifications_unread gauge',
      `bagaza_admin_notifications_unread ${unreadNotifications}`,
      '# HELP bagaza_distribution_jobs_queued Outbound WhatsApp jobs waiting.',
      '# TYPE bagaza_distribution_jobs_queued gauge',
      `bagaza_distribution_jobs_queued ${queuedJobs}`,
      '# HELP bagaza_deliveries_failed Deliveries currently marked failed.',
      '# TYPE bagaza_deliveries_failed gauge',
      `bagaza_deliveries_failed ${failedDeliveries}`,
      '# HELP bagaza_whatsapp_events_unprocessed Inbound WhatsApp events not processed yet.',
      '# TYPE bagaza_whatsapp_events_unprocessed gauge',
      `bagaza_whatsapp_events_unprocessed ${unprocessedEvents}`,
      '# HELP bagaza_payment_intents_pending Payment intents still pending.',
      '# TYPE bagaza_payment_intents_pending gauge',
      `bagaza_payment_intents_pending ${pendingIntents}`,
    );

    return reply
      .header('content-type', 'text/plain; version=0.0.4; charset=utf-8')
      .send(`${lines.join('\n')}\n`);
  });
}

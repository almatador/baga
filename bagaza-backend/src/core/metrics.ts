import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { env } from '../core/config/env.js';
import { prisma } from '../core/database/index.js';

export type MetricsAccess = 'allow' | 'unauthorized' | 'hidden';

/**
 * Fail-closed access policy for Prometheus metrics.
 *
 * - With METRICS_TOKEN set, callers must send an exact Bearer token.
 * - Without a token, production hides the endpoint (404) instead of exposing
 *   operational counts; local development keeps the read-only endpoint.
 */
export function metricsAccessDecision(input: {
  nodeEnv: string;
  configuredToken?: string;
  authorizationHeader?: string;
}): MetricsAccess {
  const token = input.configuredToken?.trim();
  if (!token) return input.nodeEnv === 'production' ? 'hidden' : 'allow';

  const expected = Buffer.from(`Bearer ${token}`, 'utf8');
  const actual = Buffer.from(input.authorizationHeader ?? '', 'utf8');
  if (actual.length !== expected.length) return 'unauthorized';
  return timingSafeEqual(actual, expected) ? 'allow' : 'unauthorized';
}

/**
 * Prometheus text exposition.
 *
 * Kept dependency-free on purpose: the numbers that matter for this shop are
 * simple counts, and a scraping endpoint must never be able to take the API down.
 */
export async function registerMetricsRoutes(app: FastifyInstance) {
  app.get('/metrics', async (request, reply) => {
    const access = metricsAccessDecision({
      nodeEnv: env.NODE_ENV,
      configuredToken: env.METRICS_TOKEN,
      authorizationHeader: request.headers.authorization,
    });

    if (access === 'hidden') {
      return reply.status(404).send({
        success: false,
        error: { code: 'NOT_FOUND', message: 'Not Found' },
      });
    }
    if (access === 'unauthorized') {
      return reply
        .status(401)
        .header('www-authenticate', 'Bearer')
        .send({ success: false, error: { code: 'UNAUTHORIZED' } });
    }

    reply.header('cache-control', 'no-store');

    let rows;
    try {
      rows = await Promise.all([
        prisma.orders.count(),
        prisma.orders.groupBy({ by: ['status'], _count: { _all: true } }),
        prisma.admin_notifications.count({ where: { read_at: null } }),
        prisma.distribution_jobs.count({ where: { status: 'queued' } }),
        prisma.deliveries.count({ where: { status: 'failed' } }),
        prisma.whatsapp_events.count({ where: { processed_at: null } }),
        prisma.whatsapp_events.count({ where: { status: 'dead' } }),
        prisma.whatsapp_messages.count({
          where: { direction: 'outbound', status: { in: ['queued', 'pending', 'sending'] } },
        }),
        prisma.whatsapp_messages.count({ where: { direction: 'outbound', status: 'failed' } }),
        prisma.whatsapp_messages.count({ where: { direction: 'outbound', status: 'unknown' } }),
        prisma.payment_intents.count({ where: { status: 'pending' } }),
      ]);
    } catch {
      return reply
        .status(503)
        .header('content-type', 'text/plain; version=0.0.4; charset=utf-8')
        .send('# metrics unavailable: database query failed\n');
    }

    const [
      ordersTotal,
      ordersByStatus,
      unreadNotifications,
      queuedJobs,
      failedDeliveries,
      unprocessedEvents,
      deadLetterEvents,
      queuedOutboxMessages,
      failedOutboxMessages,
      unknownOutboxMessages,
      pendingIntents,
    ] = rows;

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
      '# HELP bagaza_whatsapp_events_dead Inbound WhatsApp events in the dead-letter state.',
      '# TYPE bagaza_whatsapp_events_dead gauge',
      `bagaza_whatsapp_events_dead ${deadLetterEvents}`,
      '# HELP bagaza_whatsapp_outbox_queued Outbound messages waiting or currently sending.',
      '# TYPE bagaza_whatsapp_outbox_queued gauge',
      `bagaza_whatsapp_outbox_queued ${queuedOutboxMessages}`,
      '# HELP bagaza_whatsapp_outbox_failed Outbound messages in the failed state.',
      '# TYPE bagaza_whatsapp_outbox_failed gauge',
      `bagaza_whatsapp_outbox_failed ${failedOutboxMessages}`,
      '# HELP bagaza_whatsapp_outbox_unknown Outbound messages with an unknown provider outcome (never resent automatically).',
      '# TYPE bagaza_whatsapp_outbox_unknown gauge',
      `bagaza_whatsapp_outbox_unknown ${unknownOutboxMessages}`,
      '# HELP bagaza_payment_intents_pending Payment intents still pending.',
      '# TYPE bagaza_payment_intents_pending gauge',
      `bagaza_payment_intents_pending ${pendingIntents}`,
    );

    return reply
      .header('content-type', 'text/plain; version=0.0.4; charset=utf-8')
      .send(`${lines.join('\n')}\n`);
  });
}

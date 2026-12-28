import 'dotenv/config';

const isConfigured =
  process.env.WHATSAPP_PROVIDER === 'meta-cloud-api'
  && process.env.WHATSAPP_META_ENABLED === 'true';

if (!isConfigured) {
  console.log('[whatsapp] worker disabled; Meta provider is not explicitly enabled.');
  process.exitCode = 78;
} else {
  const { prisma } = await import('../src/core/database/index.js');
  const { logger } = await import('../src/core/logger/index.js');
  const { safeErrorContext } = await import('../src/core/errors/safe-error.js');
  const { metaCloudProviderFromEnv } = await import('../src/domains/whatsapp/providers/meta-cloud-api.js');
  const { processWhatsappInboxBatch } = await import('../src/domains/whatsapp/services/inbox.service.js');
  const { processWhatsappOutboxBatch } = await import('../src/domains/whatsapp/services/outbox.service.js');
  const { redactExpiredWhatsAppData } = await import('../src/domains/whatsapp/services/retention.service.js');

  const HEARTBEAT_INTERVAL_MS = 30_000;
  const RETENTION_INTERVAL_MS = 60 * 60_000;
  const POLL_INTERVAL_MS = 1_000;

  const sendEnabled = process.env.WHATSAPP_LIVE_SEND_ENABLED === 'true';

  let provider = null;
  if (sendEnabled) {
    try {
      provider = metaCloudProviderFromEnv(process.env);
    } catch (error) {
      logger.error(
        { ...safeErrorContext(error) },
        'live send flag requires an explicitly enabled Meta Cloud API provider',
      );
      process.exitCode = 78;
    }
  }

  if (process.exitCode === 78) {
    await prisma.$disconnect();
  } else {
    let stopping = false;
    let wakeSleep: (() => void) | undefined;

    const stop = (signal: string) => {
      if (stopping) {
        logger.warn({ signal }, 'Second stop signal received; forcing worker exit');
        process.exit(1);
      }
      stopping = true;
      wakeSleep?.();
      logger.info({ signal }, 'whatsapp worker stopping');
    };

    process.on('SIGINT', () => stop('SIGINT'));
    process.on('SIGTERM', () => stop('SIGTERM'));
    if (process.platform === 'win32') {
      process.on('SIGBREAK', () => stop('SIGBREAK'));
    }

    const delay = (ms: number) =>
      new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          wakeSleep = undefined;
          resolve();
        }, ms);
        wakeSleep = () => {
          clearTimeout(timer);
          wakeSleep = undefined;
          resolve();
        };
      });

    let lastRetentionRun = 0;
    let lastHeartbeatAt = Date.now();
    let lastPersistedHeartbeatAt = 0;
    let failedCycles = 0;
    let totalInbox = 0;
    let totalOutbox = 0;

    while (!stopping) {
      let inboxProcessed = 0;
      let outboxProcessed = 0;

      try {
        const inbox = await processWhatsappInboxBatch();
        inboxProcessed = inbox.length;
        totalInbox += inboxProcessed;
      } catch (error) {
        failedCycles += 1;
        logger.warn({ ...safeErrorContext(error), stage: 'inbox' }, 'whatsapp worker inbox batch failed');
      }

      if (provider) {
        try {
          const outbox = await processWhatsappOutboxBatch(provider);
          outboxProcessed = outbox.length;
          totalOutbox += outboxProcessed;
        } catch (error) {
          failedCycles += 1;
          logger.warn({ ...safeErrorContext(error), stage: 'outbox' }, 'whatsapp worker outbox batch failed');
        }
      }

      const now = Date.now();
      if (now - lastRetentionRun >= RETENTION_INTERVAL_MS) {
        try {
          await redactExpiredWhatsAppData();
          lastRetentionRun = now;
        } catch (error) {
          failedCycles += 1;
          logger.warn({ ...safeErrorContext(error), stage: 'retention' }, 'whatsapp worker retention failed');
        }
      }

      if (now - lastPersistedHeartbeatAt >= HEARTBEAT_INTERVAL_MS) {
        lastPersistedHeartbeatAt = now;
        try {
          // Proposed 006 table; when absent this is skipped and Health must
          // report worker visibility as "not tracked".
          const seenAt = new Date(now);
          await prisma.whatsapp_worker_heartbeats.upsert({
            where: { worker_name: 'bagaza-worker' },
            update: {
              last_seen_at: seenAt,
              last_inbox_count: inboxProcessed,
              last_outbox_count: outboxProcessed,
              failed_cycles: failedCycles,
              live_send_enabled: Boolean(provider),
            },
            create: {
              worker_name: 'bagaza-worker',
              last_seen_at: seenAt,
              last_inbox_count: inboxProcessed,
              last_outbox_count: outboxProcessed,
              failed_cycles: failedCycles,
              live_send_enabled: Boolean(provider),
            },
          });
        } catch {
          // Control Center heartbeat is optional until 006 is applied.
        }
      }

      if (now - lastHeartbeatAt >= HEARTBEAT_INTERVAL_MS || inboxProcessed || outboxProcessed) {
        logger.info(
          {
            inboxProcessed,
            outboxProcessed,
            totalInbox,
            totalOutbox,
            failedCycles,
            liveSendEnabled: Boolean(provider),
            heartbeat: true,
          },
          'whatsapp worker heartbeat',
        );
        lastHeartbeatAt = now;
      }

      if (!stopping) await delay(POLL_INTERVAL_MS);
    }

    await prisma.$disconnect();
    logger.info({ totalInbox, totalOutbox, failedCycles }, 'whatsapp worker stopped');
  }
}

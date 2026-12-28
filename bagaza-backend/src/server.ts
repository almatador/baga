import { buildApp } from './app.js';
import { env } from './core/config/index.js';
import { prisma } from './core/database/index.js';
import { logger } from './core/logger/index.js';
import { safeErrorContext } from './core/errors/safe-error.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

async function bootstrap() {
  const app = await buildApp();
  let shuttingDown = false;
  let forceTimer: NodeJS.Timeout | undefined;

  const shutdown = (signal: string, exitCode = 0) => {
    if (shuttingDown) {
      logger.warn({ signal }, 'Second shutdown signal received; forcing exit');
      process.exit(1);
    }
    shuttingDown = true;
    logger.info({ signal }, 'Shutdown signal received');

    forceTimer = setTimeout(() => {
      logger.error({ signal }, 'Graceful shutdown timed out');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceTimer.unref();

    void (async () => {
      try {
        await app.close();
        await prisma.$disconnect();
        if (forceTimer) clearTimeout(forceTimer);
        logger.info({ signal, exitCode }, 'Graceful shutdown completed');
        process.exit(exitCode);
      } catch (error) {
        logger.error({ ...safeErrorContext(error), signal }, 'Error during shutdown');
        process.exit(1);
      }
    })();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  if (process.platform === 'win32') {
    process.on('SIGBREAK', () => shutdown('SIGBREAK'));
  }
  process.on('unhandledRejection', (reason) => {
    logger.error({ ...safeErrorContext(reason) }, 'Unhandled rejection');
    shutdown('unhandledRejection', 1);
  });
  process.on('uncaughtException', (error) => {
    logger.fatal({ ...safeErrorContext(error) }, 'Uncaught exception');
    shutdown('uncaughtException', 1);
  });

  try {
    await prisma.$connect();
    logger.info('Database connected');

    await app.listen({
      host: env.HOST,
      port: env.PORT,
    });

    logger.info({ host: env.HOST, port: env.PORT }, 'Bagaza Backend running');
  } catch (error) {
    logger.error({ ...safeErrorContext(error) }, 'Failed to start server');
    if (forceTimer) clearTimeout(forceTimer);
    try {
      await prisma.$disconnect();
    } catch {
      // Best-effort cleanup before exiting.
    }
    process.exit(1);
  }
}

void bootstrap();

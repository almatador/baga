import { buildApp } from './app';
import { env } from './core/config';
import { prisma } from './core/database';
import { logger } from './core/logger';
async function bootstrap() {
    const app = await buildApp();
    try {
        await prisma.$connect();
        logger.info('✅ Database Connected');
        await app.listen({
            host: env.HOST,
            port: env.PORT,
        });
        logger.info(`🚀 Bagaza Backend running on ${env.HOST}:${env.PORT}`);
        const shutdown = async (signal) => {
            logger.info(`🛑 Received ${signal}. Shutting down...`);
            try {
                await app.close();
                await prisma.$disconnect();
                logger.info('✅ Graceful shutdown completed');
                process.exit(0);
            }
            catch (error) {
                logger.error({ err: error }, '❌ Error during shutdown');
                process.exit(1);
            }
        };
        process.once('SIGINT', () => shutdown('SIGINT'));
        process.once('SIGTERM', () => shutdown('SIGTERM'));
    }
    catch (error) {
        logger.error({ err: error }, '❌ Failed to start server');
        await prisma.$disconnect();
        process.exit(1);
    }
}
bootstrap();

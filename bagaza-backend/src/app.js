import Fastify from 'fastify';
import { logger } from './core/logger';
import { registerCors, registerHelmet, registerRateLimit, registerSwagger, } from './core/plugins';
export async function buildApp() {
    const app = Fastify({
        logger: false,
        genReqId: () => crypto.randomUUID(),
    });
    await registerHelmet(app);
    await registerCors(app);
    await registerRateLimit(app);
    await registerSwagger(app);
    app.get('/health', async () => {
        return {
            status: 'ok',
            service: 'bagaza-backend',
            timestamp: new Date().toISOString(),
        };
    });
    app.setErrorHandler((error, request, reply) => {
        logger.error({
            err: error,
            requestId: request.id,
        }, 'Request failed');
        reply.status(error.statusCode ?? 500).send({
            success: false,
            error: 'Internal Server Error',
            requestId: request.id,
        });
    });
    return app;
}

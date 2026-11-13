import rateLimit from '@fastify/rate-limit';
export async function registerRateLimit(app) {
    await app.register(rateLimit, {
        max: 100,
        timeWindow: '1 minute',
    });
}

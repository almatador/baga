import helmet from '@fastify/helmet';
export async function registerHelmet(app) {
    await app.register(helmet);
}

import cors from '@fastify/cors';
import { env } from '../config';
export async function registerCors(app) {
    await app.register(cors, {
        origin: env.NODE_ENV === 'development'
            ? true
            : false,
    });
}

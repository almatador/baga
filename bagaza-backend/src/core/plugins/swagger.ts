import type { FastifyInstance } from 'fastify';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { env } from '../config/index.js';

export async function registerSwagger(app: FastifyInstance) {
  if (env.NODE_ENV === 'production') return;

  await app.register(swagger, {
    openapi: {
      info: {
        title: 'Bagaza API',
        description: 'Bagaza Backend API',
        version: '1.0.0',
      },
      servers: [
        {
          url: 'http://localhost:3000',
          description: 'Development',
        },
      ],
      tags: [
        {
          name: 'System',
          description: 'System endpoints',
        },
      ],
    },
  });

  await app.register(swaggerUi, {
    routePrefix: '/docs',
  });
}


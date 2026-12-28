import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate } from '../../../core/security/auth-guards.js';
import { sendOk } from '../../../core/http/route-utils.js';
import { changePassword, getMe, login, logout, refreshSession } from '../services/auth.service.js';

const loginSchema = z.object({
  login: z.string().trim().min(1).max(255),
  password: z.string().min(1).max(1024),
});

const refreshSchema = z.object({
  refreshToken: z.string().trim().min(32).max(512),
});

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(1024),
    newPassword: z.string().min(10).max(200),
  })
  .strict();

export async function registerAuthRoutes(app: FastifyInstance) {
  app.post(
    '/login',
    {
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '1 minute',
        },
      },
    },
    async (request, reply) => {
      const body = loginSchema.parse(request.body);
      const result = await login({
        ...body,
        userAgent: request.headers['user-agent'],
        ipAddress: request.ip,
      });
      return sendOk(reply, result);
    },
  );

  app.post(
    '/refresh',
    {
      config: {
        rateLimit: {
          max: 20,
          timeWindow: '1 minute',
        },
      },
    },
    async (request, reply) => {
      const body = refreshSchema.parse(request.body);
      const result = await refreshSession(body.refreshToken);
      return sendOk(reply, result);
    },
  );

  app.post('/logout', { preHandler: authenticate }, async (request, reply) => {
    await logout(request.auth!);
    return sendOk(reply, { loggedOut: true });
  });

  app.post(
    '/change-password',
    {
      preHandler: authenticate,
      config: {
        rateLimit: {
          max: 5,
          timeWindow: '1 minute',
        },
      },
    },
    async (request, reply) => {
      const body = changePasswordSchema.parse(request.body);
      const result = await changePassword(request.auth!, body);
      return sendOk(reply, result);
    },
  );

  app.get('/me', { preHandler: authenticate }, async (request, reply) => {
    const user = await getMe(request.auth!);
    return sendOk(reply, user);
  });
}

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { verifyAccessToken } from '../../domains/auth/services/auth.service.js';
import { forbidden, unauthorized } from '../http/route-utils.js';
import { permissionForRoute } from './permissions.js';

declare module 'fastify' {
  interface FastifyRequest {
    auth?: {
      userId: bigint;
      sessionId: bigint;
      tenantId?: bigint;
      roles: string[];
      permissions: string[];
    };
  }
}

export async function authenticate(request: FastifyRequest) {
  const header = request.headers.authorization;
  if (!header?.startsWith('Bearer ')) unauthorized();

  const token = header.slice('Bearer '.length).trim();
  if (!token) unauthorized();

  request.auth = await verifyAccessToken(token);
}

export function requirePermission(permission: string) {
  return async (request: FastifyRequest) => {
    await authenticate(request);
    if (!request.auth?.permissions.includes(permission)) forbidden();
  };
}

export function requireRole(role: string) {
  return async (request: FastifyRequest) => {
    await authenticate(request);
    if (!request.auth?.roles.includes(role)) forbidden();
  };
}

export async function registerProtectedRoutes(
  app: FastifyInstance,
  prefix: string,
  registerRoutes: (instance: FastifyInstance) => Promise<void>,
) {
  await app.register(
    async (secure) => {
      secure.addHook('preHandler', async (request: FastifyRequest) => {
        const routePath = request.routeOptions.url ?? request.url;
        const permission = permissionForRoute(prefix, request.method, routePath);
        if (!permission) forbidden('Route is not permitted');
        await requirePermission(permission)(request);
      });

      await secure.register(registerRoutes);
    },
    { prefix },
  );
}


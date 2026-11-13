import type { FastifyReply } from 'fastify';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { AppError } from '../errors/app-error.js';

export const idParamSchema = z.object({
  id: z.coerce.number().int().positive(),
});

export const bigIdParamSchema = z.object({
  id: z.coerce.bigint().positive(),
});

export const paginationSchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  q: z.string().trim().min(1).optional(),
  sortBy: z.string().trim().min(1).optional(),
  sortDir: z.enum(['asc', 'desc']).default('desc'),
});

export function sendOk(reply: FastifyReply, data: unknown, statusCode = 200) {
  return reply.status(statusCode).send({
    success: true,
    data: sanitize(data),
  });
}

export function sanitize(value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) return value.map(sanitize);
  if (value instanceof Date) return value.toISOString();
  if (value && typeof value === 'object') {
    if ('toJSON' in value && typeof value.toJSON === 'function') {
      return value.toJSON();
    }

    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, sanitize(item)]),
    );
  }
  return value;
}

export function notFound(message = 'Record not found'): never {
  throw new AppError(message, 404, 'NOT_FOUND');
}

export function conflict(message: string): never {
  throw new AppError(message, 409, 'CONFLICT');
}

export function badRequest(message: string, details?: unknown): never {
  throw new AppError(message, 400, 'BAD_REQUEST', details);
}

export function unauthorized(message = 'Authentication required'): never {
  throw new AppError(message, 401, 'UNAUTHORIZED');
}

export function forbidden(message = 'Insufficient permissions'): never {
  throw new AppError(message, 403, 'FORBIDDEN');
}

export function serviceUnavailable(message = 'Service unavailable'): never {
  throw new AppError(message, 503, 'SERVICE_UNAVAILABLE');
}

export function pageArgs(page: number, limit: number) {
  return {
    take: limit,
    skip: (page - 1) * limit,
  };
}

export function toInputJson(value: unknown): Prisma.InputJsonValue | undefined {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

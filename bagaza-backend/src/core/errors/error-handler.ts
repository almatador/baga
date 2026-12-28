import { Prisma } from '@prisma/client';
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { logger } from '../logger/index.js';
import { AppError } from './app-error.js';
import { safeErrorContext } from './safe-error.js';

export function errorHandler(
  error: FastifyError | Error,
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const mapped = mapError(error);

  if (mapped.statusCode >= 500) {
    logger.error(
      {
        ...safeErrorContext(error),
        requestId: request.id,
        statusCode: mapped.statusCode,
        code: mapped.code,
        method: request.method,
        route: request.routeOptions?.url,
      },
      'Request failed',
    );
  } else {
    logger.warn(
      {
        ...safeErrorContext(error),
        requestId: request.id,
        statusCode: mapped.statusCode,
        code: mapped.code,
        message: mapped.message,
      },
      'Request rejected',
    );
  }

  reply.status(mapped.statusCode).send({
    success: false,
    error: {
      code: mapped.code,
      message: mapped.message,
      details: mapped.details,
    },
    requestId: request.id,
  });
}

function mapError(error: unknown) {
  if (error instanceof AppError || isAppErrorLike(error)) {
    return {
      statusCode: error.statusCode,
      code: error.code,
      message: error.message,
      details: error.details,
    };
  }

  if (error instanceof ZodError || isZodErrorLike(error)) {
    const issues = error instanceof ZodError ? error.issues : error.issues;
    return {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      message: 'Invalid request data',
      details: issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    };
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') {
      return {
        statusCode: 409,
        code: 'UNIQUE_CONSTRAINT',
        message: 'A record with the same unique value already exists',
      };
    }

    if (error.code === 'P2003') {
      return {
        statusCode: 409,
        code: 'FOREIGN_KEY_CONSTRAINT',
        message: 'The referenced record does not exist or is still in use',
      };
    }

    if (error.code === 'P2025') {
      return {
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'Record not found',
      };
    }

    if (['P1001', 'P1002', 'P1008', 'P1017'].includes(error.code)) {
      return {
        statusCode: 503,
        code: 'DATABASE_UNAVAILABLE',
        message: 'Database is temporarily unavailable',
      };
    }

    if (error.code === 'P2021' || error.code === 'P2022') {
      return {
        statusCode: 503,
        code: 'SCHEMA_NOT_READY',
        message: 'The database schema has not been upgraded for this feature',
      };
    }
  }

  const fastifyStatus =
    typeof error === 'object' &&
    error !== null &&
    'statusCode' in error &&
    typeof error.statusCode === 'number'
      ? error.statusCode
      : undefined;

  return {
    statusCode: fastifyStatus ?? 500,
    code: fastifyStatus && fastifyStatus < 500 ? 'REQUEST_ERROR' : 'INTERNAL_ERROR',
    message: fastifyStatus && fastifyStatus < 500 ? 'Request failed' : 'Internal Server Error',
    details: undefined,
  };
}

function isAppErrorLike(error: unknown): error is AppError {
  return (
    typeof error === 'object' &&
    error !== null &&
    'statusCode' in error &&
    typeof error.statusCode === 'number' &&
    'code' in error &&
    typeof error.code === 'string' &&
    'message' in error &&
    typeof error.message === 'string'
  );
}

function isZodErrorLike(error: unknown): error is { issues: Array<{ path: Array<string | number>; message: string }> } {
  return (
    typeof error === 'object' &&
    error !== null &&
    'issues' in error &&
    Array.isArray(error.issues) &&
    error.issues.every(
      (issue) =>
        typeof issue === 'object' &&
        issue !== null &&
        'path' in issue &&
        Array.isArray(issue.path) &&
        'message' in issue &&
        typeof issue.message === 'string',
    )
  );
}

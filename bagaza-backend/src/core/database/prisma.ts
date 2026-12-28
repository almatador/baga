import type { Prisma } from '@prisma/client';
import { PrismaClient } from '@prisma/client';
import { prismaDatasourceUrl } from './connection-url.js';

declare global {
  var prisma: PrismaClient | undefined;
}

const datasourceUrl = prismaDatasourceUrl(
  process.env.DATABASE_URL,
  process.env.PRISMA_CONNECTION_LIMIT,
);

export const prisma =
  global.prisma ??
  new PrismaClient({
    log: ['error', 'warn'],
    ...(datasourceUrl ? { datasourceUrl } : {}),
  });

if (process.env.NODE_ENV !== 'production') {
  global.prisma = prisma;
}

/**
 * Interactive transaction defaults.
 *
 * Prisma defaults to a 2s wait for a connection and a 5s total budget. The
 * managed MySQL plan this project runs on answers from a remote proxy, so a
 * multi-step order transaction (10+ round-trips) can legitimately exceed 5s
 * under load. A transaction that is aborted halfway is far worse than one that
 * takes 12 seconds, so the budget is raised here, in one place.
 */
export const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 20_000 } as const;

export function transaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(fn, TRANSACTION_OPTIONS);
}

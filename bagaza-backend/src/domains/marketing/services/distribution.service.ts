import { createHash } from 'node:crypto';
import { hostname } from 'node:os';
import { Prisma } from '@prisma/client';
import { prisma } from '../../../core/database/index.js';
import { conflict, notFound } from '../../../core/http/route-utils.js';
import { buildProductBroadcast } from '../../products/services/publish.service.js';

/**
 * Outbound distribution queue.
 *
 * Jobs are leased (never picked twice), retried with backoff, and a target whose
 * consecutive failures cross the threshold gets a circuit breaker so we stop
 * hammering a group that removed the bot.
 */

export type OutboundPayload = {
  text: string;
  images: string[];
  productId: number;
  code: string;
};

export type DistributionSender = (input: {
  platform: string;
  externalId: string;
  payload: OutboundPayload;
}) => Promise<{ messageId?: string }>;

const WORKER_ID = `${hostname()}-${process.pid}`;
const LEASE_SECONDS = 90;
const MAX_CONSECUTIVE_FAILURES = 5;
const CIRCUIT_MINUTES = 30;

export async function enqueueProductBroadcast(input: {
  productId: number;
  targetIds: bigint[];
  priceOverride?: string | number | null;
  runAt?: Date;
  idempotencyPrefix?: string;
}) {
  if (!input.targetIds.length) conflict('At least one target is required');

  const payload = await buildProductBroadcast(input.productId, {
    priceOverride: input.priceOverride ?? null,
  });

  const payloadJson = {
    text: payload.text,
    images: payload.images,
    productId: payload.productId,
    code: payload.code,
  } as Prisma.InputJsonValue;

  const payloadHash = createHash('sha256').update(stableStringify(payloadJson)).digest('hex');
  const prefix = input.idempotencyPrefix ?? `broadcast:${input.productId}:${isoDay(new Date())}`;

  const created = [];
  for (const targetId of input.targetIds) {
    const target = await prisma.platform_targets.findUnique({ where: { id: targetId } });
    if (!target) notFound(`Target ${targetId} not found`);
    if (!target.active) continue;

    const job = await prisma.distribution_jobs.upsert({
      where: { idempotency_key: `${prefix}:${targetId}` },
      update: {},
      create: {
        platform: target.platform,
        job_type: 'product_broadcast',
        target_id: targetId,
        product_id: BigInt(input.productId),
        payload_json: payloadJson,
        payload_hash: payloadHash,
        idempotency_key: `${prefix}:${targetId}`,
        // MySQL DATETIME(0) rounds fractional seconds *up*, which can push a
        // job one second into the future and hide it from an immediate drain.
        run_at: floorToSecond(input.runAt ?? new Date()),
        status: 'queued',
      },
    });

    created.push(job);
  }

  return { payload, jobs: created };
}

/**
 * Claims and executes a single queued job.
 * Returns null when there is nothing to do.
 */
export async function runNextJob(sender: DistributionSender) {
  const now = new Date();

  const candidate = await prisma.distribution_jobs.findFirst({
    where: {
      status: 'queued',
      run_at: { lte: now },
      OR: [{ lease_expires_at: null }, { lease_expires_at: { lt: now } }],
    },
    orderBy: [{ run_at: 'asc' }, { id: 'asc' }],
    include: { platform_targets: true },
  });

  if (!candidate) return null;
  if (!candidate.platform_targets.active) {
    await prisma.distribution_jobs.update({
      where: { id: candidate.id },
      data: { status: 'canceled', last_error: 'Target is inactive' },
    });
    return { jobId: candidate.id.toString(), status: 'canceled' as const };
  }

  if (
    candidate.platform_targets.circuit_open_until &&
    candidate.platform_targets.circuit_open_until.getTime() > now.getTime()
  ) {
    await prisma.distribution_jobs.update({
      where: { id: candidate.id },
      data: {
        status: 'queued',
        run_at: candidate.platform_targets.circuit_open_until,
        last_error: 'Target circuit breaker is open',
      },
    });
    return { jobId: candidate.id.toString(), status: 'deferred' as const };
  }

  // Lease atomically — a second worker that raced us updates 0 rows and backs off.
  const lease = await prisma.distribution_jobs.updateMany({
    where: { id: candidate.id, status: 'queued' },
    data: {
      status: 'processing',
      lease_owner: WORKER_ID,
      lease_expires_at: new Date(Date.now() + LEASE_SECONDS * 1000),
      attempts: { increment: 1 },
    },
  });

  if (lease.count !== 1) return null;

  const job = await prisma.distribution_jobs.findUniqueOrThrow({ where: { id: candidate.id } });
  const payload = job.payload_json as unknown as OutboundPayload;
  const started = Date.now();

  try {
    const result = await sender({
      platform: job.platform,
      externalId: candidate.platform_targets.external_id,
      payload,
    });

    await prisma.$transaction([
      prisma.distribution_attempts.create({
        data: {
          job_id: job.id,
          attempt_no: job.attempts,
          latency_ms: Date.now() - started,
          response_id: result.messageId ?? null,
          success: true,
        },
      }),
      prisma.distribution_jobs.update({
        where: { id: job.id },
        data: {
          status: 'done',
          lease_owner: null,
          lease_expires_at: null,
          last_error: null,
          last_error_code: null,
        },
      }),
      prisma.platform_targets.update({
        where: { id: job.target_id },
        data: { last_success_at: new Date(), consecutive_failures: 0 },
      }),
    ]);

    return { jobId: job.id.toString(), status: 'done' as const };
  } catch (error) {
    const messageText = error instanceof Error ? error.message : String(error);
    const exhausted = job.attempts >= job.max_attempts;

    const target = candidate.platform_targets;
    const consecutive = target.consecutive_failures + 1;

    await prisma.$transaction([
      prisma.distribution_attempts.create({
        data: {
          job_id: job.id,
          attempt_no: job.attempts,
          latency_ms: Date.now() - started,
          error_message: messageText.slice(0, 1000),
          success: false,
        },
      }),
      prisma.distribution_jobs.update({
        where: { id: job.id },
        data: {
          status: exhausted ? 'failed' : 'queued',
          run_at: exhausted ? job.run_at : new Date(Date.now() + backoffMs(job.attempts)),
          lease_owner: null,
          lease_expires_at: null,
          last_error: messageText.slice(0, 1000),
        },
      }),
      prisma.platform_targets.update({
        where: { id: job.target_id },
        data: {
          consecutive_failures: consecutive,
          ...(consecutive >= MAX_CONSECUTIVE_FAILURES
            ? { circuit_open_until: new Date(Date.now() + CIRCUIT_MINUTES * 60_000) }
            : {}),
        },
      }),
    ]);

    return { jobId: job.id.toString(), status: exhausted ? ('failed' as const) : ('retry' as const) };
  }
}

/** Processes queued jobs until the queue is empty or the budget is exhausted. */
export async function drainQueue(sender: DistributionSender, options: { max?: number } = {}) {
  const max = options.max ?? 25;
  const processed: Array<Awaited<ReturnType<typeof runNextJob>>> = [];

  for (let index = 0; index < max; index += 1) {
    const result = await runNextJob(sender);
    if (!result) break;
    processed.push(result);
  }

  return processed;
}

function backoffMs(attempt: number): number {
  return Math.min(2 ** attempt, 300) * 1000;
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** DATETIME(0) has second precision; truncate before writing, never round up. */
function floorToSecond(date: Date): Date {
  return new Date(Math.floor(date.getTime() / 1000) * 1000);
}

export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

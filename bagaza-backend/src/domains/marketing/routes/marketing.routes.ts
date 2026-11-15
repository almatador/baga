import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../../../core/database/index.js';
import { conflict, bigIdParamSchema, notFound, pageArgs, paginationSchema, sendOk, toInputJson } from '../../../core/http/route-utils.js';
import { enqueueProductBroadcast } from '../services/distribution.service.js';

const targetSchema = z.object({
  platform: z.enum(['wa_group', 'telegram', 'wa_channel', 'wa_direct']),
  external_id: z.string().trim().min(1),
  name: z.string().trim().max(255).optional().nullable(),
  active: z.boolean().optional(),
  daily_cap: z.number().int().positive().optional().nullable(),
  cooldown_seconds: z.number().int().nonnegative().optional().nullable(),
  rate_limit_per_min: z.number().int().positive().optional().nullable(),
});

const jobSchema = z.object({
  platform: z.enum(['wa_group', 'telegram', 'wa_channel', 'wa_direct']),
  job_type: z.enum(['product_broadcast', 'direct_message', 'ops_test', 'system']).default('product_broadcast'),
  target_id: z.coerce.bigint().positive(),
  product_id: z.coerce.bigint().positive().optional().nullable(),
  payload_json: z.unknown(),
  idempotency_key: z.string().trim().min(1),
  run_at: z.coerce.date().default(() => new Date()),
  max_attempts: z.number().int().positive().max(20).optional(),
});

export async function registerDistributionRoutes(app: FastifyInstance) {
  app.get('/targets', async (request, reply) => {
    const query = paginationSchema.parse(request.query);
    const [items, total] = await prisma.$transaction([
      prisma.platform_targets.findMany({
        orderBy: { created_at: query.sortDir },
        ...pageArgs(query.page, query.limit),
      }),
      prisma.platform_targets.count(),
    ]);
    return sendOk(reply, { items, total, page: query.page, limit: query.limit });
  });

  app.post('/targets', async (request, reply) => {
    const data = targetSchema.parse(request.body);
    const target = await prisma.platform_targets.create({ data });
    return sendOk(reply, target, 201);
  });

  app.get('/jobs', async (request, reply) => {
    const query = paginationSchema.parse(request.query);
    const [items, total] = await prisma.$transaction([
      prisma.distribution_jobs.findMany({
        include: { platform_targets: true, distribution_attempts: true },
        orderBy: { created_at: query.sortDir },
        ...pageArgs(query.page, query.limit),
      }),
      prisma.distribution_jobs.count(),
    ]);
    return sendOk(reply, { items, total, page: query.page, limit: query.limit });
  });

  app.post('/jobs', async (request, reply) => {
    const body = jobSchema.parse(request.body);
    const payloadJson = toInputJson(body.payload_json) ?? {};
    const payloadHash = createHash('sha256').update(stableStringify(payloadJson)).digest('hex');
    const job = await createDistributionJob({ ...body, payload_json: payloadJson, payload_hash: payloadHash });
    return sendOk(reply, job, 201);
  });

  app.patch('/jobs/:id/cancel', async (request, reply) => {
    const { id } = bigIdParamSchema.parse(request.params);
    const update = await prisma.distribution_jobs.updateMany({
      where: { id, status: { in: ['queued', 'leased', 'processing'] } },
      data: { status: 'canceled', updated_at: new Date() },
    });
    if (update.count !== 1) {
      const existing = await prisma.distribution_jobs.findUnique({ where: { id } });
      if (!existing) notFound('Distribution job not found');
      conflict('Distribution job cannot be canceled in its current status');
    }
    const job = await prisma.distribution_jobs.findUniqueOrThrow({ where: { id } });
    return sendOk(reply, job);
  });

  /**
   * Builds the WhatsApp message from the product and queues one job per target.
   * The message is generated server-side so the preview and the sent text are
   * guaranteed to be identical.
   */
  app.post('/broadcast', async (request, reply) => {
    const body = broadcastSchema.parse(request.body);
    const result = await enqueueProductBroadcast({
      productId: body.product_id,
      targetIds: body.target_ids,
      priceOverride: body.price_override ?? null,
      runAt: body.run_at,
      idempotencyPrefix: body.idempotency_prefix,
    });

    return sendOk(
      reply,
      {
        message: result.payload.text,
        images: result.payload.images,
        queued: result.jobs.length,
        skipped: result.skipped,
        jobs: result.jobs.map((job) => ({ id: job.id.toString(), status: job.status })),
      },
      201,
    );
  });

  app.get('/queue', async (_request, reply) => {
    const [queued, processing, done, failed, next] = await prisma.$transaction([
      prisma.distribution_jobs.count({ where: { status: 'queued' } }),
      prisma.distribution_jobs.count({ where: { status: 'processing' } }),
      prisma.distribution_jobs.count({ where: { status: 'done' } }),
      prisma.distribution_jobs.count({ where: { status: { in: ['failed', 'dead'] } } }),
      prisma.distribution_jobs.findFirst({
        where: { status: 'queued' },
        orderBy: { run_at: 'asc' },
        select: { id: true, run_at: true, platform: true, target_id: true },
      }),
    ]);

    return sendOk(reply, {
      queued,
      processing,
      done,
      failed,
      nextRunAt: next?.run_at?.toISOString() ?? null,
      nextJobId: next?.id?.toString() ?? null,
    });
  });
}

const broadcastSchema = z.object({
  product_id: z.number().int().positive(),
  target_ids: z.array(z.coerce.bigint().positive()).min(1).max(100),
  price_override: z.union([z.string(), z.number()]).optional().nullable(),
  run_at: z.coerce.date().optional(),
  idempotency_prefix: z.string().trim().min(1).max(120).optional(),
});

async function createDistributionJob(data: z.infer<typeof jobSchema> & { payload_json: Prisma.InputJsonValue; payload_hash: string }) {
  try {
    return await prisma.distribution_jobs.create({ data });
  } catch (error) {
    if (isPrismaUniqueConflict(error)) {
      const existing = await prisma.distribution_jobs.findUnique({
        where: { idempotency_key: data.idempotency_key },
        include: { platform_targets: true, distribution_attempts: true },
      });
      if (existing && existing.payload_hash === data.payload_hash) return existing;
      conflict('Idempotency key was already used with a different payload');
    }
    throw error;
  }
}

function isPrismaUniqueConflict(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
  ) || (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'P2002'
  );
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

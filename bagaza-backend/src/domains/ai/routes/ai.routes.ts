import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../../core/database/index.js';
import { badRequest, notFound, sendOk } from '../../../core/http/route-utils.js';
import { saveImage } from '../../products/services/upload.service.js';
import {
  applyJob,
  createJob,
  getJob,
  listJobs,
  providerStatusPayload,
  refreshJob,
} from '../services/ai.service.js';
import { IMAGE_EDIT_OPERATIONS } from '../services/image-provider.js';

const jobParamsSchema = z.object({ id: z.string().uuid() });

const jobSchema = z.object({
  product_id: z.coerce.number().int().positive(),
  variant_id: z.coerce.number().int().positive().optional().nullable(),
  image_url: z.string().trim().max(1000).optional().nullable(),
  operation: z.enum(IMAGE_EDIT_OPERATIONS),
  options: z.record(z.string(), z.unknown()).optional(),
});

const localImageSchema = z.object({
  product_id: z.coerce.number().int().positive(),
  data_url: z.string().trim().min(100),
  color: z.string().trim().max(100).optional().nullable(),
});

/** `data:image/png;base64,...` → Buffer, with a strict MIME whitelist. */
function decodeDataUrl(dataUrl: string): Buffer {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\r\n]+)$/.exec(dataUrl);
  if (!match?.[2]) badRequest('Expected a base64 PNG, JPEG or WebP data URL');
  return Buffer.from(match[2], 'base64');
}

export async function registerAiRoutes(app: FastifyInstance) {
  app.get('/status', async (_request, reply) => sendOk(reply, providerStatusPayload()));

  app.get('/jobs', async (_request, reply) => sendOk(reply, { items: listJobs() }));

  app.get('/jobs/:id', async (request, reply) => {
    const { id } = jobParamsSchema.parse(request.params);
    return sendOk(reply, await refreshJob(id));
  });

  app.post('/jobs', async (request, reply) => {
    const body = jobSchema.parse(request.body);
    const result = await createJob(body);
    if (!result.configured) {
      return reply.code(503).send({
        success: false,
        error: {
          code: 'AI_PROVIDER_NOT_CONFIGURED',
          message: 'AI image editing is not configured on this server',
          details: result.status,
        },
      });
    }
    return sendOk(reply, result.job, 202);
  });

  app.post('/jobs/:id/apply', async (request, reply) => {
    const { id } = jobParamsSchema.parse(request.params);
    return sendOk(reply, await applyJob(id));
  });

  /**
   * Local canvas tools (crop/resize/watermark/social template) run in the
   * browser. This endpoint stores their output and appends it as a new gallery
   * image after an explicit user action; the source image is preserved.
   */
  app.post('/local-images', async (request, reply) => {
    const body = localImageSchema.parse(request.body);
    const product = await prisma.products.findUnique({ where: { id: body.product_id } });
    if (!product) notFound('Product not found');

    const saved = await saveImage(decodeDataUrl(body.data_url));
    const image = await prisma.product_images.create({
      data: {
        product_id: body.product_id,
        url: saved.url,
        color: body.color?.trim() || null,
      },
    });
    return sendOk(reply, { ...saved, image }, 201);
  });

  app.get('/jobs/:id/original', async (request, reply) => {
    const { id } = jobParamsSchema.parse(request.params);
    const job = getJob(id);
    return sendOk(reply, {
      id: job.id,
      original_image_url: job.original_image_url,
      result_url: job.result_url,
    });
  });
}

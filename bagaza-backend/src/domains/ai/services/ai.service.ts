import { randomUUID } from 'node:crypto';
import { prisma } from '../../../core/database/index.js';
import { badRequest, conflict, notFound } from '../../../core/http/route-utils.js';
import {
  getImageProvider,
  IMAGE_EDIT_OPERATIONS,
  type ImageEditOperation,
  type ImageEditingProvider,
} from './image-provider.js';
import { PersistentJobStore } from './job-store.js';

/**
 * AI image jobs.
 *
 * Jobs are stored in a small JSON file (`AI_JOB_STORE_PATH`) so they survive a
 * restart without a schema migration. The product image is never modified
 * automatically: `applyJob` only appends a *new* gallery image after an explicit
 * user action.
 */

export type AiJobStatus = 'queued' | 'processing' | 'succeeded' | 'failed';

export type AiJob = {
  id: string;
  product_id: number;
  variant_id: number | null;
  operation: ImageEditOperation;
  original_image_url: string;
  status: AiJobStatus;
  provider: string;
  provider_job_id: string | null;
  result_url: string | null;
  error: string | null;
  applied_image_id: number | null;
  created_at: string;
  updated_at: string;
};

const jobStore = new PersistentJobStore<AiJob>();
await jobStore.load();

function snapshot(job: AiJob): AiJob {
  return { ...job };
}

export function listJobs() {
  return jobStore
    .list()
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map(snapshot);
}

export function getJob(id: string) {
  const job = jobStore.get(id);
  if (!job) notFound('AI job not found or expired');
  return job;
}

export async function createJob(
  input: {
    product_id: number;
    variant_id?: number | null;
    image_url?: string | null;
    operation: ImageEditOperation;
    options?: Record<string, unknown>;
  },
  provider: ImageEditingProvider = getImageProvider(),
) {
  if (!IMAGE_EDIT_OPERATIONS.includes(input.operation)) {
    badRequest(`Unknown operation. Allowed: ${IMAGE_EDIT_OPERATIONS.join(', ')}`);
  }

  const product = await prisma.products.findUnique({
    where: { id: input.product_id },
    include: { product_images: true },
  });
  if (!product) notFound('Product not found');

  let imageUrl = input.image_url?.trim() || null;
  if (imageUrl) {
    const owned = product.product_images.some((image) => image.url === imageUrl);
    if (!owned) {
      badRequest(
        'image_url must be one of the product gallery images. Upload the image to the product first.',
      );
    }
  } else {
    imageUrl = product.product_images[0]?.url ?? null;
  }
  if (!imageUrl) badRequest('Product has no gallery image to edit');

  const variantId: number | null = input.variant_id ?? null;
  if (variantId) {
    const variant = await prisma.product_variants.findFirst({
      where: { id: variantId, product_id: input.product_id },
      select: { id: true },
    });
    if (!variant) badRequest('Variant does not belong to this product');
  }

  if (!provider.configured) {
    return {
      configured: false,
      job: null,
      status: providerStatusPayload(provider),
    };
  }

  const submitted = await provider.submit({
    imageUrl,
    operation: input.operation,
    options: input.options,
  });

  const now = new Date().toISOString();
  const job: AiJob = {
    id: randomUUID(),
    product_id: input.product_id,
    variant_id: variantId,
    operation: input.operation,
    original_image_url: imageUrl,
    status: 'queued',
    provider: provider.name,
    provider_job_id: submitted.providerJobId,
    result_url: null,
    error: null,
    applied_image_id: null,
    created_at: now,
    updated_at: now,
  };
  await jobStore.put(job);

  return { configured: true, job: snapshot(job), status: providerStatusPayload(provider) };
}

export async function refreshJob(
  id: string,
  provider: ImageEditingProvider = getImageProvider(),
) {
  const job = getJob(id);
  if (!job.provider_job_id) return snapshot(job);
  if (job.status === 'succeeded' || job.status === 'failed') return snapshot(job);

  if (!provider.configured) {
    job.status = 'failed';
    job.error = 'The image provider is no longer configured';
    job.updated_at = new Date().toISOString();
    await jobStore.put(job);
    return snapshot(job);
  }

  const result = await provider.poll(job.provider_job_id);
  job.status = result.status;
  job.result_url = result.resultUrl ?? null;
  job.error = result.error ?? null;
  job.updated_at = new Date().toISOString();
  await jobStore.put(job);
  return snapshot(job);
}

/**
 * Explicitly appends the provider result as an extra product image. The
 * original image row is untouched and no other image is deleted.
 */
export async function applyJob(id: string) {
  const job = getJob(id);
  if (job.status !== 'succeeded' || !job.result_url) {
    conflict('Only succeeded jobs with a result image can be applied');
  }
  if (job.applied_image_id) {
    const existing = await prisma.product_images.findUnique({
      where: { id: job.applied_image_id },
    });
    if (existing) return { job: snapshot(job), image: existing, alreadyApplied: true };
  }

  const product = await prisma.products.findUnique({ where: { id: job.product_id } });
  if (!product) notFound('Product not found');

  const image = await prisma.product_images.create({
    data: { product_id: job.product_id, url: job.result_url, color: null },
  });
  job.applied_image_id = image.id;
  job.updated_at = new Date().toISOString();
  await jobStore.put(job);

  return { job: snapshot(job), image, alreadyApplied: false };
}

export function providerStatusPayload(provider: ImageEditingProvider = getImageProvider()) {
  return {
    provider: provider.name,
    configured: provider.configured,
    capabilities: provider.capabilities,
    jobStorage: jobStore.durable ? 'file' : 'memory',
    jobStorageNote: jobStore.durable
      ? 'Jobs are kept in a JSON file and survive a server restart for up to 24 hours.'
      : 'File persistence is disabled; jobs reset when the server restarts.',
  };
}

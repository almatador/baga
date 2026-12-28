import { AppError } from '../../../core/errors/app-error.js';

/** Operations that require a real image-editing provider. */
export const IMAGE_EDIT_OPERATIONS = [
  'remove_background',
  'studio_background',
  'relight',
  'cleanup',
] as const;

export type ImageEditOperation = (typeof IMAGE_EDIT_OPERATIONS)[number];

export type ImageEditRequest = {
  imageUrl: string;
  operation: ImageEditOperation;
  options?: Record<string, unknown>;
};

export type ProviderPollResult = {
  status: 'queued' | 'processing' | 'succeeded' | 'failed';
  resultUrl?: string | null;
  error?: string | null;
};

export interface ImageEditingProvider {
  readonly name: string;
  readonly configured: boolean;
  readonly capabilities: readonly ImageEditOperation[];
  submit(request: ImageEditRequest): Promise<{ providerJobId: string }>;
  poll(providerJobId: string): Promise<ProviderPollResult>;
}

const REQUIRED_CREDENTIALS = ['AI_IMAGE_ENDPOINT', 'AI_IMAGE_API_KEY'] as const;

/**
 * A deliberately generic HTTP adapter. It does not pretend a vendor exists: the
 * operator must point AI_IMAGE_ENDPOINT at a service implementing:
 *   POST {endpoint}/jobs  -> { "id": "..." }
 *   GET  {endpoint}/jobs/{id} -> { "status": "...", "result_url": "...", "error": "..." }
 * with an `Authorization: Bearer <AI_IMAGE_API_KEY>` header.
 */
class HttpImageProvider implements ImageEditingProvider {
  readonly name = 'http-json';
  readonly configured = true;
  readonly capabilities = IMAGE_EDIT_OPERATIONS;

  constructor(
    private readonly endpoint: string,
    private readonly apiKey: string,
  ) {}

  async submit(request: ImageEditRequest) {
    const response = await fetch(`${this.endpoint.replace(/\/$/, '')}/jobs`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        image_url: request.imageUrl,
        operation: request.operation,
        options: request.options ?? {},
      }),
    });
    const body = await safeJson(response);
    if (!response.ok) {
      throw new AppError(
        'Image provider rejected the job',
        502,
        'AI_PROVIDER_ERROR',
        { status: response.status, body },
      );
    }
    const id = body && typeof body === 'object' ? (body as Record<string, unknown>).id : null;
    if (!id) {
      throw new AppError(
        'Image provider returned no job id',
        502,
        'AI_PROVIDER_INVALID_RESPONSE',
      );
    }
    return { providerJobId: String(id) };
  }

  async poll(providerJobId: string): Promise<ProviderPollResult> {
    const response = await fetch(
      `${this.endpoint.replace(/\/$/, '')}/jobs/${encodeURIComponent(providerJobId)}`,
      { headers: { authorization: `Bearer ${this.apiKey}` } },
    );
    const body = await safeJson(response);
    if (!response.ok) {
      throw new AppError(
        'Image provider status check failed',
        502,
        'AI_PROVIDER_ERROR',
        { status: response.status, body },
      );
    }
    const record = (body ?? {}) as Record<string, unknown>;
    const status = String(record.status ?? '');
    if (!['queued', 'processing', 'succeeded', 'failed'].includes(status)) {
      throw new AppError(
        'Image provider returned an unknown status',
        502,
        'AI_PROVIDER_INVALID_RESPONSE',
        { status },
      );
    }
    return {
      status: status as ProviderPollResult['status'],
      resultUrl: record.result_url ? String(record.result_url) : null,
      error: record.error ? String(record.error) : null,
    };
  }
}

class UnconfiguredImageProvider implements ImageEditingProvider {
  readonly name = 'unconfigured';
  readonly configured = false;
  readonly capabilities: readonly ImageEditOperation[] = [];

  async submit(): Promise<{ providerJobId: string }> {
    throw new AppError(
      'AI image editing is not configured on this server',
      503,
      'AI_PROVIDER_NOT_CONFIGURED',
      {
        provider: this.name,
        required_credentials: REQUIRED_CREDENTIALS,
        note: 'Crop, resize, watermark and social templates run locally in the browser and need no provider.',
      },
    );
  }

  async poll(): Promise<ProviderPollResult> {
    return this.submit().then(() => ({ status: 'failed' as const }));
  }
}

export function getImageProvider(env: NodeJS.ProcessEnv = process.env): ImageEditingProvider {
  const endpoint = env.AI_IMAGE_ENDPOINT?.trim();
  const apiKey = env.AI_IMAGE_API_KEY?.trim();
  if (!endpoint || !apiKey) return new UnconfiguredImageProvider();

  try {
    const url = new URL(endpoint);
    if (!['http:', 'https:'].includes(url.protocol)) return new UnconfiguredImageProvider();
  } catch {
    return new UnconfiguredImageProvider();
  }

  return new HttpImageProvider(endpoint, apiKey);
}

export function providerStatus(provider = getImageProvider()) {
  return {
    provider: provider.name,
    configured: provider.configured,
    capabilities: provider.capabilities,
    requiredCredentials: REQUIRED_CREDENTIALS,
    localTools: ['crop', 'resize', 'watermark', 'social_template'],
    note: provider.configured
      ? 'AI jobs are forwarded to the configured HTTP provider.'
      : 'Background removal, studio backgrounds, relighting and cleanup stay disabled until AI_IMAGE_ENDPOINT and AI_IMAGE_API_KEY are set.',
  };
}

async function safeJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

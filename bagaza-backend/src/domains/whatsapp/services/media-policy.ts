/**
 * Offline WhatsApp media policy helpers.
 *
 * No network fetch, file write, or database access happens here. The
 * functions validate provider-supplied media URLs, declared/downloaded media
 * types, and size limits before any storage step is implemented.
 */

export const WHATSAPP_MEDIA_MAX_BYTES = 16 * 1024 * 1024;

export const WHATSAPP_MEDIA_EXTENSIONS = Object.freeze({
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'video/mp4': 'mp4',
  'application/pdf': 'pdf',
} as const);

export type WhatsAppMediaMimeType = keyof typeof WHATSAPP_MEDIA_EXTENSIONS;

const DEFAULT_META_MEDIA_HOSTS = Object.freeze(['lookaside.fbsbx.com']);

export type MediaPolicyErrorCode =
  | 'invalid_limit'
  | 'invalid_size'
  | 'empty_media'
  | 'media_too_large'
  | 'unsupported_media_type'
  | 'unverified_media_type'
  | 'media_type_mismatch';

export type MediaValidationResult =
  | { ok: true; mimeType: WhatsAppMediaMimeType; extension: string; sizeBytes: number }
  | { ok: false; code: MediaPolicyErrorCode };

export type MetaMediaUrlValidationResult =
  | { ok: true; url: URL }
  | {
      ok: false;
      code:
        | 'invalid_url'
        | 'insecure_protocol'
        | 'credentials_not_allowed'
        | 'disallowed_host'
        | 'disallowed_port';
    };

function normalizeMimeType(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.split(';')[0]?.trim().toLowerCase() ?? '';
  return normalized || null;
}

function mediaExtension(mimeType: string): string | null {
  return WHATSAPP_MEDIA_EXTENSIONS[mimeType as WhatsAppMediaMimeType] ?? null;
}

function validateLimit(maxBytes: number): void {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new RangeError('Media size limit must be a positive safe integer');
  }
}

function validateDescriptor(
  mimeType: unknown,
  sizeBytes: unknown,
  maxBytes: number,
): MediaValidationResult {
  validateLimit(maxBytes);
  if (typeof sizeBytes !== 'number' || !Number.isSafeInteger(sizeBytes) || sizeBytes < 0) {
    return { ok: false, code: 'invalid_size' };
  }
  if (sizeBytes === 0) return { ok: false, code: 'empty_media' };
  if (sizeBytes > maxBytes) return { ok: false, code: 'media_too_large' };

  const normalized = normalizeMimeType(mimeType);
  const extension = normalized ? mediaExtension(normalized) : null;
  if (!normalized || !extension) return { ok: false, code: 'unsupported_media_type' };

  return {
    ok: true,
    mimeType: normalized as WhatsAppMediaMimeType,
    extension,
    sizeBytes,
  };
}

/** Validates MIME allowlist and size from metadata before download. */
export function validateMediaDescriptor(input: {
  mimeType: unknown;
  sizeBytes: unknown;
  maxBytes?: number;
}): MediaValidationResult {
  const maxBytes = input.maxBytes ?? WHATSAPP_MEDIA_MAX_BYTES;
  return validateDescriptor(input.mimeType, input.sizeBytes, maxBytes);
}

/** Identifies an allowlisted MIME type from magic bytes, ignoring declared headers. */
export function sniffMediaMimeType(bytes: Uint8Array): WhatsAppMediaMimeType | null {
  if (!(bytes instanceof Uint8Array)) return null;

  const ascii = (start: number, end: number) =>
    Buffer.from(bytes.subarray(start, end)).toString('latin1');

  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') {
    return 'image/webp';
  }
  if (bytes.length >= 4 && ascii(0, 4) === 'OggS') {
    return 'audio/ogg';
  }
  if (bytes.length >= 3 && ascii(0, 3) === 'ID3') {
    return 'audio/mpeg';
  }
  const second = bytes[1];
  if (bytes.length >= 2 && bytes[0] === 0xff && second !== undefined && (second & 0xe0) === 0xe0) {
    return 'audio/mpeg';
  }
  if (bytes.length >= 12 && ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12);
    if (brand === 'M4A ' || brand === 'M4B ') return 'audio/mp4';
    if (['isom', 'iso2', 'mp41', 'mp42', 'M4V ', 'avc1'].includes(brand)) return 'video/mp4';
    return null;
  }
  if (bytes.length >= 5 && ascii(0, 5) === '%PDF-') {
    return 'application/pdf';
  }
  return null;
}

/**
 * Validates downloaded bytes against the declared MIME type and size limit.
 * A file with unknown magic bytes or a type mismatch is rejected.
 */
export function validateDownloadedMedia(input: {
  declaredMimeType: unknown;
  bytes: Uint8Array;
  maxBytes?: number;
}): MediaValidationResult {
  if (!(input.bytes instanceof Uint8Array)) {
    return { ok: false, code: 'invalid_size' };
  }
  const descriptor = validateDescriptor(
    input.declaredMimeType,
    input.bytes.byteLength,
    input.maxBytes ?? WHATSAPP_MEDIA_MAX_BYTES,
  );
  if (!descriptor.ok) return descriptor;

  const detected = sniffMediaMimeType(input.bytes);
  if (!detected) return { ok: false, code: 'unverified_media_type' };
  if (detected !== descriptor.mimeType) return { ok: false, code: 'media_type_mismatch' };

  return descriptor;
}

/**
 * Validates a Meta media download URL before a server-side fetch. Only HTTPS,
 * default port, no embedded credentials, and an explicit host allowlist pass.
 */
export function validateMetaMediaDownloadUrl(
  rawUrl: unknown,
  options: { allowedHosts?: readonly string[] } = {},
): MetaMediaUrlValidationResult {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return { ok: false, code: 'invalid_url' };
  }
  if (rawUrl.length > 4096) {
    return { ok: false, code: 'invalid_url' };
  }

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, code: 'invalid_url' };
  }

  if (url.protocol !== 'https:') {
    return { ok: false, code: 'insecure_protocol' };
  }
  if (url.username || url.password) {
    return { ok: false, code: 'credentials_not_allowed' };
  }
  if (url.port) {
    return { ok: false, code: 'disallowed_port' };
  }

  const hostname = url.hostname.toLowerCase();
  const allowedHosts = (options.allowedHosts ?? DEFAULT_META_MEDIA_HOSTS).map((host) =>
    host.trim().toLowerCase().replace(/\.$/, ''),
  );
  if (!allowedHosts.length || !allowedHosts.includes(hostname)) {
    return { ok: false, code: 'disallowed_host' };
  }
  if (url.pathname === '/' || url.pathname === '') {
    return { ok: false, code: 'invalid_url' };
  }

  return { ok: true, url };
}

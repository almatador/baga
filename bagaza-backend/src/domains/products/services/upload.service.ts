import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { env } from '../../../core/config/env.js';
import { badRequest } from '../../../core/http/route-utils.js';

/**
 * Product image storage.
 *
 * Files live on disk under UPLOAD_DIR (served from /uploads). That keeps the
 * deployment single-node and dependency-free; swapping in S3 later only means
 * changing `saveImage` and `deleteImage`.
 */

export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

export function uploadsDir(): string {
  return resolve(process.cwd(), env.UPLOAD_DIR ?? 'uploads');
}

export function publicUrlFor(filename: string): string {
  const base = env.PUBLIC_BASE_URL?.replace(/\/+$/, '');
  return base ? `${base}/uploads/${filename}` : `/uploads/${filename}`;
}

/** Verifies the actual bytes, not just the Content-Type header the client sent. */
export function detectImageType(buffer: Buffer): string | null {
  if (buffer.length < 12) return null;

  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';

  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  if (
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }

  return null;
}

export async function saveImage(buffer: Buffer) {
  if (!buffer.length) badRequest('The uploaded file is empty');
  if (buffer.length > env.MAX_UPLOAD_MB * 1024 * 1024) {
    badRequest(`Image exceeds the ${env.MAX_UPLOAD_MB} MB limit`);
  }

  const detected = detectImageType(buffer);
  if (!detected) {
    badRequest('Unsupported image. Upload a JPEG, PNG or WebP file.');
  }

  const dir = uploadsDir();
  await mkdir(dir, { recursive: true });

  const filename = `${Date.now()}-${randomUUID()}${EXTENSIONS[detected]}`;
  await writeFile(join(dir, filename), buffer);

  return {
    filename,
    mimeType: detected,
    url: publicUrlFor(filename),
    bytes: buffer.length,
  };
}

/** Best-effort removal for URLs we produced ourselves. Never throws. */
export async function deleteImageByUrl(url: string): Promise<boolean> {
  try {
    const match = /\/uploads\/([A-Za-z0-9._-]+)$/.exec(url);
    if (!match?.[1]) return false;

    const filename = match[1];
    if (extname(filename) === '' || filename.includes('..')) return false;

    await unlink(join(uploadsDir(), filename));
    return true;
  } catch {
    return false;
  }
}

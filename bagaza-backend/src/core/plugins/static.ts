import type { FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { env } from '../config/env.js';

/** Only validated product image extensions are served from the upload directory. */
export function isAllowedUploadPath(pathname: string): boolean {
  if (!pathname || pathname.includes('..') || pathname.includes('\\') || pathname.includes('\0')) {
    return false;
  }
  return /\.(?:jpe?g|png|webp)$/i.test(pathname);
}

/** Serves uploaded images at /uploads and the admin SPA at /admin. */
export async function registerStatic(app: FastifyInstance) {
  const uploadRoot = resolve(process.cwd(), env.UPLOAD_DIR ?? 'uploads');
  await mkdir(uploadRoot, { recursive: true });

  await app.register(fastifyStatic, {
    root: uploadRoot,
    prefix: '/uploads/',
    decorateReply: false,
    maxAge: '7d',
    index: false,
    dotfiles: 'deny',
    allowedPath: (pathname) => isAllowedUploadPath(pathname),
    setHeaders: (response) => {
      response.header('X-Content-Type-Options', 'nosniff');
      response.header('Content-Security-Policy', "default-src 'none'; sandbox");
      response.header('Cross-Origin-Resource-Policy', 'same-site');
    },
  });

  // The SPA files are not fingerprinted, so caching them for an hour hides
  // dashboard updates. Always revalidate the admin HTML/JS/CSS.
  await app.register(fastifyStatic, {
    root: resolve(process.cwd(), 'public', 'admin'),
    prefix: '/admin/',
    decorateReply: false,
    maxAge: 0,
    index: ['index.html'],
    dotfiles: 'deny',
  });

  // Public tokenized supplier confirmation page. The token lives in the URL
  // fragment, so it is never sent to the server as part of this request.
  await app.register(fastifyStatic, {
    root: resolve(process.cwd(), 'public', 'supplier-confirm'),
    prefix: '/supplier-confirm/',
    decorateReply: false,
    maxAge: 0,
    index: ['index.html'],
    dotfiles: 'deny',
  });
}

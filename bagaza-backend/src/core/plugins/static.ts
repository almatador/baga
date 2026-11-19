import type { FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { env } from '../config/env.js';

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
  });

  // The SPA files are not fingerprinted, so caching them for an hour hides
  // dashboard updates. Always revalidate the admin HTML/JS/CSS.
  await app.register(fastifyStatic, {
    root: resolve(process.cwd(), 'public', 'admin'),
    prefix: '/admin/',
    decorateReply: false,
    maxAge: 0,
    index: ['index.html'],
  });
}

import type { FastifyInstance } from 'fastify';
import multipart from '@fastify/multipart';
import { env } from '../config/env.js';

/** Multipart uploads, capped by MAX_UPLOAD_MB so a huge file cannot exhaust memory. */
export async function registerMultipart(app: FastifyInstance) {
  await app.register(multipart, {
    limits: {
      fileSize: env.MAX_UPLOAD_MB * 1024 * 1024,
      files: 1,
      fields: 5,
    },
  });
}

import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { writeAudit } from '../../../core/audit/index.js';
import { AppError } from '../../../core/errors/app-error.js';
import { sendOk } from '../../../core/http/route-utils.js';
import {
  EmbeddedSignupError,
  buildEmbeddedSignupConfig,
  exchangeEmbeddedSignupCode,
  readEmbeddedSignupEnv,
} from '../services/embedded-signup.service.js';

const exchangeSchema = z
  .object({
    code: z.string().trim().min(20).max(4096),
    waba_id: z.string().trim().regex(/^\d{5,32}$/),
    phone_number_id: z.string().trim().regex(/^\d{5,32}$/),
  })
  .strict();

function unavailable(
  reply: FastifyReply,
  message: string,
  code: string,
  details?: unknown,
) {
  return reply.code(503).send({
    success: false,
    error: {
      code,
      message,
      ...(details === undefined ? {} : { details }),
    },
  });
}

export async function registerWhatsappConnectionRoutes(app: FastifyInstance) {
  /** Read-only readiness for the merchant dashboard. Never returns a secret. */
  app.get('/connection', async (_request, reply) => {
    reply.header('cache-control', 'no-store');
    return sendOk(reply, readEmbeddedSignupEnv());
  });

  /**
   * Exchange the one-time code from FB.login and verify that the WABA and
   * phone number belong to the token before reporting success.
   */
  app.post(
    '/connection/exchange',
    {
      bodyLimit: 64 * 1024,
      config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      const readiness = readEmbeddedSignupEnv();
      if (!readiness.enabled) {
        return unavailable(reply, 'Embedded Signup is disabled.', 'EMBEDDED_SIGNUP_DISABLED');
      }
      if (!readiness.ready) {
        return unavailable(
          reply,
          'Embedded Signup is not configured.',
          'EMBEDDED_SIGNUP_NOT_CONFIGURED',
          { missing: readiness.missing },
        );
      }

      const body = exchangeSchema.parse(request.body);
      const config = buildEmbeddedSignupConfig();
      if (!config) {
        return unavailable(
          reply,
          'Embedded Signup is not configured.',
          'EMBEDDED_SIGNUP_NOT_CONFIGURED',
          { missing: readiness.missing },
        );
      }

      try {
        const result = await exchangeEmbeddedSignupCode(config, {
          code: body.code,
          wabaId: body.waba_id,
          phoneNumberId: body.phone_number_id,
        });

        await writeAudit(request, {
          action: 'whatsapp.connection.exchange',
          entityType: 'whatsapp_connection',
          details: {
            verified: result.verified,
            configuredMatch: result.configuredMatch,
            subscribed: result.subscribed,
          },
        });

        reply.header('cache-control', 'no-store');
        return sendOk(reply, result);
      } catch (error) {
        if (error instanceof EmbeddedSignupError) {
          await writeAudit(request, {
            action: 'whatsapp.connection.exchange_failed',
            entityType: 'whatsapp_connection',
            details: { code: error.code },
          });
          throw new AppError(error.message, error.statusCode, error.code);
        }
        throw error;
      }
    },
  );
}

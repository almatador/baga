import type { FastifyInstance } from 'fastify';
import helmet from '@fastify/helmet';

/**
 * The admin SPA loads Meta's Facebook JS SDK for Embedded Signup. Keep the
 * policy as narrow as the SDK allows; script-src never uses unsafe-inline or
 * unsafe-eval (inline styles remain allowed for the existing admin markup).
 */
export async function registerHelmet(app: FastifyInstance) {
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        'default-src': ["'self'"],
        'base-uri': ["'self'"],
        'font-src': ["'self'", 'https:', 'data:'],
        'form-action': ["'self'"],
        'frame-ancestors': ["'self'"],
        'img-src': ["'self'", 'data:', 'https://www.facebook.com', 'https://static.xx.fbcdn.net'],
        'object-src': ["'none'"],
        'script-src': ["'self'", 'https://connect.facebook.net'],
        'script-src-attr': ["'none'"],
        'style-src': ["'self'", 'https:', "'unsafe-inline'"],
        'connect-src': ["'self'", 'https://graph.facebook.com', 'https://www.facebook.com'],
        'frame-src': ["'self'", 'https://www.facebook.com', 'https://web.facebook.com'],
        'upgrade-insecure-requests': [],
      },
    },
    // FB.login opens a cross-origin popup and returns its result via postMessage.
    // The default same-origin policy severs the opener and breaks the flow.
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  });
}

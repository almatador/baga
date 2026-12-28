import Fastify from 'fastify';
import { env } from './core/config/index.js';
import { prisma } from './core/database/index.js';
import { errorHandler } from './core/errors/error-handler.js';
import {
  registerCors,
  registerHelmet,
  registerMultipart,
  registerRateLimit,
  registerStatic,
  registerSwagger,
} from './core/plugins/index.js';
import { registerMetricsRoutes } from './core/metrics.js';
import { registerProtectedRoutes } from './core/security/auth-guards.js';
import { registerAiRoutes } from './domains/ai/routes/ai.routes.js';
import { registerAnalyticsRoutes } from './domains/analytics/routes/analytics.routes.js';
import { registerDashboardRoutes } from './domains/analytics/routes/dashboard.routes.js';
import { registerAuthRoutes } from './domains/auth/routes/auth.routes.js';
import { registerCategoriesRoutes } from './domains/categories/routes/categories.routes.js';
import { registerConversationsRoutes } from './domains/conversations/routes/conversations.routes.js';
import { registerCustomersRoutes } from './domains/customers/routes/customers.routes.js';
import { registerFinanceRoutes } from './domains/finance/routes/finance.routes.js';
import { registerSettlementsRoutes } from './domains/finance/routes/settlements.routes.js';
import { registerInventoryRoutes } from './domains/inventory/routes/inventory.routes.js';
import { registerDistributionRoutes } from './domains/marketing/routes/marketing.routes.js';
import { registerNotificationsRoutes } from './domains/notifications/routes/notifications.routes.js';
import { registerAgentRoutes } from './domains/orders/routes/agent.routes.js';
import { registerOrdersRoutes } from './domains/orders/routes/orders.routes.js';
import { registerSupplierConfirmationRoutes } from './domains/orders/routes/supplier-confirmation.routes.js';
import { registerInvoicesRoutes } from './domains/payments/routes/payments.routes.js';
import { registerPaymentIntentsRoutes } from './domains/payments/routes/intents.routes.js';
import { registerWebhookRoutes } from './domains/payments/routes/webhooks.routes.js';
import { registerProductsRoutes } from './domains/products/routes/products.routes.js';
import { registerReservationsRoutes } from './domains/reservations/routes/reservations.routes.js';
import { registerSettingsRoutes } from './domains/settings/routes/settings.routes.js';
import { registerDeliveriesRoutes } from './domains/shipping/routes/deliveries.routes.js';
import { registerSuppliersRoutes } from './domains/stores/routes/stores.routes.js';
import { registerUsersRoutes } from './domains/users/routes/users.routes.js';
import { registerWhatsappRoutes } from './domains/whatsapp/routes/whatsapp.routes.js';
import { registerWhatsappControlCenterRoutes } from './domains/whatsapp/routes/control-center.routes.js';
import { registerWhatsappConnectionRoutes } from './domains/whatsapp/routes/connection.routes.js';
import { registerMetaWebhookRoutes } from './domains/whatsapp/routes/meta-webhook.routes.js';

export async function buildApp() {
  const app = Fastify({
    logger: false,
    trustProxy: env.TRUST_PROXY,
    genReqId: () => crypto.randomUUID(),
  });

  await registerHelmet(app);
  await registerCors(app);
  await registerRateLimit(app);
  await registerSwagger(app);
  await registerMultipart(app);
  await registerStatic(app);
  app.setErrorHandler(errorHandler);

  app.get('/health', async () => {
    let database: 'ok' | 'down' = 'ok';
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch {
      database = 'down';
    }

    return {
      success: database === 'ok',
      status: database === 'ok' ? 'ok' : 'degraded',
      service: 'bagaza-backend',
      database,
      timestamp: new Date().toISOString(),
    };
  });

  app.get('/ready', async (_request, reply) => {
    let database: 'ok' | 'down' = 'ok';
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch {
      database = 'down';
    }

    const ready = database === 'ok';
    return reply.status(ready ? 200 : 503).send({
      success: ready,
      status: ready ? 'ready' : 'not_ready',
      service: 'bagaza-backend',
      checks: { database },
      timestamp: new Date().toISOString(),
    });
  });

  await registerMetricsRoutes(app);

  app.get('/', async (_request, reply) => reply.redirect('/admin/'));
  app.get('/admin', async (_request, reply) => reply.redirect('/admin/'));
  app.get('/supplier-confirm', async (_request, reply) => reply.redirect('/supplier-confirm/'));

  await app.register(registerAuthRoutes, { prefix: '/auth' });
  await app.register(registerSupplierConfirmationRoutes, { prefix: '/supplier-confirm' });

  await registerProtectedRoutes(app, '/products', registerProductsRoutes);
  await registerProtectedRoutes(app, '/categories', registerCategoriesRoutes);
  await registerProtectedRoutes(app, '/customers', registerCustomersRoutes);
  await registerProtectedRoutes(app, '/inventory', registerInventoryRoutes);
  await registerProtectedRoutes(app, '/orders', registerOrdersRoutes);
  await registerProtectedRoutes(app, '/reservations', registerReservationsRoutes);
  await registerProtectedRoutes(app, '/suppliers', registerSuppliersRoutes);
  await registerProtectedRoutes(app, '/invoices', registerInvoicesRoutes);
  await registerProtectedRoutes(app, '/payments', registerPaymentIntentsRoutes);
  await app.register(registerWebhookRoutes, { prefix: '/webhooks' });
  await app.register(registerMetaWebhookRoutes, { prefix: '/webhooks' });
  await registerProtectedRoutes(app, '/conversations', registerConversationsRoutes);
  await registerProtectedRoutes(app, '/distribution', registerDistributionRoutes);
  await registerProtectedRoutes(app, '/whatsapp', registerWhatsappRoutes);
  await registerProtectedRoutes(app, '/whatsapp', registerWhatsappControlCenterRoutes);
  await registerProtectedRoutes(app, '/whatsapp', registerWhatsappConnectionRoutes);
  await registerProtectedRoutes(app, '/analytics', registerAnalyticsRoutes);
  await registerProtectedRoutes(app, '/dashboard', registerDashboardRoutes);
  await registerProtectedRoutes(app, '/settings', registerSettingsRoutes);
  await registerProtectedRoutes(app, '/deliveries', registerDeliveriesRoutes);
  await registerProtectedRoutes(app, '/agent', registerAgentRoutes);
  await registerProtectedRoutes(app, '/settlements', registerSettlementsRoutes);
  await registerProtectedRoutes(app, '/finance', registerFinanceRoutes);
  await registerProtectedRoutes(app, '/notifications', registerNotificationsRoutes);
  await registerProtectedRoutes(app, '/users', registerUsersRoutes);
  await registerProtectedRoutes(app, '/ai', registerAiRoutes);

  return app;
}

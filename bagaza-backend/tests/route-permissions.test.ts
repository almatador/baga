import { describe, expect, it } from 'vitest';
import { permissionForRoute } from '../src/core/security/permissions.js';

const routes: Array<[string, string, string, string]> = [
  ['analytics', '/analytics', 'GET', '/summary'],
  ['categories', '/categories', 'GET', '/'],
  ['categories', '/categories', 'GET', '/:id'],
  ['categories', '/categories', 'POST', '/'],
  ['categories', '/categories', 'PATCH', '/:id'],
  ['categories', '/categories', 'DELETE', '/:id'],
  ['customers', '/customers', 'GET', '/'],
  ['customers', '/customers', 'GET', '/:id'],
  ['customers', '/customers', 'POST', '/'],
  ['customers', '/customers', 'PATCH', '/:id'],
  ['customers', '/customers', 'DELETE', '/:id'],
  ['inventory', '/inventory', 'GET', '/'],
  ['inventory', '/inventory', 'GET', '/:id'],
  ['inventory', '/inventory', 'PATCH', '/:id'],
  ['orders', '/orders', 'GET', '/'],
  ['orders', '/orders', 'GET', '/:id'],
  ['orders', '/orders', 'POST', '/'],
  ['orders', '/orders', 'PATCH', '/:id'],
  ['products', '/products', 'GET', '/'],
  ['products', '/products', 'GET', '/:id'],
  ['products', '/products', 'POST', '/'],
  ['products', '/products', 'PATCH', '/:id'],
  ['products', '/products', 'DELETE', '/:id'],
  ['products', '/products', 'POST', '/:id/images'],
  ['products', '/products', 'DELETE', '/:id/images/:imageId'],
  ['reservations', '/reservations', 'GET', '/'],
  ['reservations', '/reservations', 'GET', '/:id'],
  ['reservations', '/reservations', 'POST', '/'],
  ['reservations', '/reservations', 'PATCH', '/:id'],
  ['conversations', '/conversations', 'GET', '/messages'],
  ['conversations', '/conversations', 'POST', '/messages'],
  ['conversations', '/conversations', 'GET', '/state/:id'],
  ['conversations', '/conversations', 'PUT', '/state/:id'],
  ['suppliers', '/suppliers', 'GET', '/'],
  ['suppliers', '/suppliers', 'POST', '/'],
  ['suppliers', '/suppliers', 'GET', '/:id'],
  ['suppliers', '/suppliers', 'PATCH', '/:id'],
  ['suppliers', '/suppliers', 'PATCH', '/:id/status'],
  ['suppliers', '/suppliers', 'POST', '/orders'],
  ['suppliers', '/suppliers', 'POST', '/payments'],
  ['suppliers', '/suppliers', 'GET', '/orders/:id'],
  ['invoices', '/invoices', 'GET', '/'],
  ['invoices', '/invoices', 'POST', '/'],
  ['invoices', '/invoices', 'GET', '/:id'],
  ['invoices', '/invoices', 'PATCH', '/:id'],
  ['distribution', '/distribution', 'GET', '/targets'],
  ['distribution', '/distribution', 'POST', '/targets'],
  ['distribution', '/distribution', 'GET', '/jobs'],
  ['distribution', '/distribution', 'POST', '/jobs'],
  ['distribution', '/distribution', 'PATCH', '/jobs/:id/cancel'],
  ['whatsapp', '/whatsapp', 'GET', '/groups'],
  ['whatsapp', '/whatsapp', 'POST', '/groups'],
  ['whatsapp', '/whatsapp', 'PATCH', '/groups/:id'],
  ['whatsapp', '/whatsapp', 'GET', '/messages'],
  ['whatsapp', '/whatsapp', 'POST', '/messages'],
  ['whatsapp', '/whatsapp', 'GET', '/threads'],
  ['whatsapp', '/whatsapp', 'GET', '/threads/:id'],
  ['whatsapp', '/whatsapp', 'POST', '/threads/:id/read'],
  ['whatsapp', '/whatsapp', 'POST', '/threads/:id/messages'],
  ['whatsapp', '/whatsapp', 'POST', '/messages/:id/retry'],
  ['whatsapp', '/whatsapp', 'GET', '/templates'],
  ['whatsapp', '/whatsapp', 'POST', '/threads/:id/customer'],
  ['whatsapp', '/whatsapp', 'POST', '/threads/:id/orders'],
  ['whatsapp', '/whatsapp', 'GET', '/settings'],
  ['whatsapp', '/whatsapp', 'GET', '/connection'],
  ['whatsapp', '/whatsapp', 'POST', '/connection/exchange'],
  ['whatsapp', '/whatsapp', 'GET', '/quick-replies'],
  ['whatsapp', '/whatsapp', 'POST', '/quick-replies'],
  ['whatsapp', '/whatsapp', 'PATCH', '/quick-replies/:id'],
  ['whatsapp', '/whatsapp', 'DELETE', '/quick-replies/:id'],
  ['whatsapp', '/whatsapp', 'GET', '/threads/:id/notes'],
  ['whatsapp', '/whatsapp', 'POST', '/threads/:id/notes'],
  ['whatsapp', '/whatsapp', 'DELETE', '/threads/:id/notes/:noteId'],
  ['whatsapp', '/whatsapp', 'PATCH', '/threads/:id/status'],
  ['whatsapp', '/whatsapp', 'GET', '/threads/:id/customer-candidates'],
  ['whatsapp', '/whatsapp', 'POST', '/threads/:id/customer/create'],
  ['whatsapp', '/whatsapp', 'POST', '/threads/:id/attachments'],
  ['whatsapp', '/whatsapp', 'GET', '/templates/list'],
  ['whatsapp', '/whatsapp', 'POST', '/templates/local'],
  ['whatsapp', '/whatsapp', 'DELETE', '/templates/local/:id'],
  ['whatsapp', '/whatsapp', 'POST', '/templates/sync'],
  ['whatsapp', '/whatsapp', 'GET', '/templates/status-mappings'],
  ['whatsapp', '/whatsapp', 'PUT', '/templates/status-mappings'],
  ['whatsapp', '/whatsapp', 'POST', '/templates/test-send'],
  ['whatsapp', '/whatsapp', 'GET', '/automation'],
  ['whatsapp', '/whatsapp', 'PUT', '/automation/settings'],
  ['whatsapp', '/whatsapp', 'GET', '/automation/keyword-triggers'],
  ['whatsapp', '/whatsapp', 'POST', '/automation/keyword-triggers'],
  ['whatsapp', '/whatsapp', 'PATCH', '/automation/keyword-triggers/:id'],
  ['whatsapp', '/whatsapp', 'DELETE', '/automation/keyword-triggers/:id'],
  ['whatsapp', '/whatsapp', 'GET', '/health'],
  ['whatsapp', '/whatsapp', 'POST', '/events/:id/reprocess'],
  ['whatsapp', '/whatsapp', 'POST', '/messages/:id/reprocess'],
  ['settings', '/settings', 'GET', '/conversation'],
  ['settings', '/settings', 'PUT', '/conversation/:key'],
  ['settings', '/settings', 'GET', '/overview'],
  ['settings', '/settings', 'GET', '/audit-logs'],
  ['settings', '/settings', 'GET', '/whatsapp'],
  ['settings', '/settings', 'PUT', '/whatsapp'],
  ['orders', '/orders', 'POST', '/:id/approve'],
  ['orders', '/orders', 'POST', '/:id/cancel'],
  ['orders', '/orders', 'POST', '/:id/assign'],
  ['orders', '/orders', 'POST', '/:id/dispatch'],
  ['orders', '/orders', 'POST', '/:id/supplier-request'],
  ['orders', '/orders', 'POST', '/:id/supplier-response'],
  ['orders', '/orders', 'GET', '/:id/supplier-link'],
  ['products', '/products', 'GET', '/:id/variants'],
  ['products', '/products', 'POST', '/:id/variants'],
  ['products', '/products', 'PATCH', '/:id/variants/:variantId'],
  ['products', '/products', 'POST', '/:id/publish'],
  ['inventory', '/inventory', 'GET', '/variants'],
  ['inventory', '/inventory', 'GET', '/variants/:variantId/movements'],
  ['inventory', '/inventory', 'POST', '/variants/:variantId/receive'],
  ['inventory', '/inventory', 'POST', '/variants/:variantId/adjust'],
  ['deliveries', '/deliveries', 'GET', '/'],
  ['deliveries', '/deliveries', 'GET', '/agents'],
  ['deliveries', '/deliveries', 'POST', '/agents'],
  ['deliveries', '/deliveries', 'PATCH', '/agents/:agentId'],
  ['deliveries', '/deliveries', 'POST', '/:id/reassign'],
  ['agent', '/agent', 'GET', '/orders'],
  ['agent', '/agent', 'GET', '/summary'],
  ['agent', '/agent', 'POST', '/orders/:id/pickup'],
  ['agent', '/agent', 'POST', '/orders/:id/delivered'],
  ['agent', '/agent', 'POST', '/orders/:id/failed'],
  ['settlements', '/settlements', 'GET', '/'],
  ['settlements', '/settlements', 'GET', '/outstanding'],
  ['settlements', '/settlements', 'POST', '/'],
  ['finance', '/finance', 'GET', '/balances'],
  ['finance', '/finance', 'GET', '/ledger'],
  ['dashboard', '/dashboard', 'GET', '/summary'],
];

describe('actual route permission coverage', () => {
  it.each(routes)('%s: %s %s', (_name, prefix, method, path) => {
    expect(permissionForRoute(prefix, method, path)).toBeDefined();
  });

  it('keeps agent delivery reads scoped to the agent portal', () => {
    expect(permissionForRoute('/deliveries', 'GET', '/')).toBe('deliveries.manage');
    expect(permissionForRoute('/deliveries', 'GET', '/agents')).toBe('deliveries.manage');
    expect(permissionForRoute('/deliveries', 'POST', '/agents')).toBe('deliveries.manage');
    expect(permissionForRoute('/deliveries', 'PATCH', '/agents/:agentId')).toBe('deliveries.manage');
    expect(permissionForRoute('/agent', 'GET', '/orders')).toBe('deliveries.read');
  });

  it('gates the supplier token behind orders.supplier', () => {
    expect(permissionForRoute('/orders', 'GET', '/:id/supplier-link')).toBe('orders.supplier');
    expect(permissionForRoute('/orders', 'POST', '/:id/supplier-link')).toBeUndefined();
  });

  it('gates WhatsApp connection status and code exchange', () => {
    expect(permissionForRoute('/whatsapp', 'GET', '/connection')).toBe('whatsapp.read');
    expect(permissionForRoute('/whatsapp', 'POST', '/connection/exchange')).toBe('whatsapp.manage');
  });

  it('maps the WhatsApp Control Center endpoints to least-privilege permissions', () => {
    expect(permissionForRoute('/whatsapp', 'GET', '/quick-replies')).toBe('whatsapp.read');
    expect(permissionForRoute('/whatsapp', 'POST', '/quick-replies')).toBe('whatsapp.manage');
    expect(permissionForRoute('/whatsapp', 'PATCH', '/quick-replies/:id')).toBe('whatsapp.manage');
    expect(permissionForRoute('/whatsapp', 'DELETE', '/quick-replies/:id')).toBe('whatsapp.manage');
    expect(permissionForRoute('/whatsapp', 'GET', '/threads/:id/notes')).toBe('whatsapp.read');
    expect(permissionForRoute('/whatsapp', 'POST', '/threads/:id/notes')).toBe('whatsapp.manage');
    expect(permissionForRoute('/whatsapp', 'DELETE', '/threads/:id/notes/:noteId')).toBe('whatsapp.manage');
    expect(permissionForRoute('/whatsapp', 'PATCH', '/threads/:id/status')).toBe('whatsapp.manage');
    expect(permissionForRoute('/whatsapp', 'GET', '/threads/:id/customer-candidates')).toBe('whatsapp.read');
    expect(permissionForRoute('/whatsapp', 'POST', '/threads/:id/customer/create')).toBe('customers.create');
    expect(permissionForRoute('/whatsapp', 'POST', '/threads/:id/attachments')).toBe('whatsapp.send');
    expect(permissionForRoute('/whatsapp', 'GET', '/templates/list')).toBe('whatsapp.read');
    expect(permissionForRoute('/whatsapp', 'POST', '/templates/local')).toBe('whatsapp.manage');
    expect(permissionForRoute('/whatsapp', 'DELETE', '/templates/local/:id')).toBe('whatsapp.manage');
    expect(permissionForRoute('/whatsapp', 'POST', '/templates/sync')).toBe('whatsapp.manage');
    expect(permissionForRoute('/whatsapp', 'GET', '/templates/status-mappings')).toBe('whatsapp.read');
    expect(permissionForRoute('/whatsapp', 'PUT', '/templates/status-mappings')).toBe('whatsapp.manage');
    expect(permissionForRoute('/whatsapp', 'POST', '/templates/test-send')).toBe('whatsapp.send');
    expect(permissionForRoute('/whatsapp', 'GET', '/automation')).toBe('whatsapp.read');
    expect(permissionForRoute('/whatsapp', 'GET', '/automation/keyword-triggers')).toBe('whatsapp.read');
    expect(permissionForRoute('/whatsapp', 'PUT', '/automation/settings')).toBe('whatsapp.manage');
    expect(permissionForRoute('/whatsapp', 'POST', '/automation/keyword-triggers')).toBe('whatsapp.manage');
    expect(permissionForRoute('/whatsapp', 'PATCH', '/automation/keyword-triggers/:id')).toBe('whatsapp.manage');
    expect(permissionForRoute('/whatsapp', 'DELETE', '/automation/keyword-triggers/:id')).toBe('whatsapp.manage');
    expect(permissionForRoute('/whatsapp', 'GET', '/health')).toBe('whatsapp.read');
    expect(permissionForRoute('/whatsapp', 'POST', '/events/:id/reprocess')).toBe('whatsapp.manage');
    expect(permissionForRoute('/whatsapp', 'POST', '/messages/:id/reprocess')).toBe('whatsapp.send');
    expect(permissionForRoute('/whatsapp', 'POST', '/threads/:id/status')).toBeUndefined();
    expect(permissionForRoute('/whatsapp', 'POST', '/health')).toBeUndefined();
    expect(permissionForRoute('/whatsapp', 'GET', '/events/:id/reprocess')).toBeUndefined();
  });
});

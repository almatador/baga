import { describe, expect, it } from 'vitest';
import { permissionForRoute, permissions } from '../src/core/security/permissions.js';

describe('permissionForRoute', () => {
  it('maps product CRUD methods correctly', () => {
    expect(permissionForRoute('/products', 'GET', '/')).toBe(permissions.products.read);
    expect(permissionForRoute('/products', 'POST', '/')).toBe(permissions.products.create);
    expect(permissionForRoute('/products', 'PATCH', '/:id')).toBe(permissions.products.update);
    expect(permissionForRoute('/products', 'DELETE', '/:id')).toBe(permissions.products.delete);
  });

  it('requires image-management permission for image mutations', () => {
    expect(permissionForRoute('/products', 'POST', '/:id/images')).toBe(permissions.products.images);
    expect(permissionForRoute('/products', 'DELETE', '/:id/images/:imageId')).toBe(permissions.products.images);
  });

  it('does not grant permissions to unknown routes or methods', () => {
    expect(permissionForRoute('/unknown', 'GET', '/')).toBeUndefined();
    expect(permissionForRoute('/products', 'OPTIONS', '/')).toBeUndefined();
  });

  it('does not grant update permission for deletion when delete permission is undefined', () => {
    expect(permissionForRoute('/reservations', 'DELETE', '/:id')).toBeUndefined();
    expect(permissionForRoute('/invoices', 'DELETE', '/:id')).toBeUndefined();
  });

  it('maps conversation and WhatsApp routes to their intended permissions', () => {
    expect(permissionForRoute('/conversations', 'GET', '/messages')).toBe(permissions.conversations.read);
    expect(permissionForRoute('/conversations', 'POST', '/messages')).toBe(permissions.conversations.write);
    expect(permissionForRoute('/whatsapp', 'POST', '/messages')).toBe(permissions.whatsapp.send);
    expect(permissionForRoute('/whatsapp', 'POST', '/threads/:id/orders')).toBe(permissions.orders.create);
    expect(permissionForRoute('/whatsapp', 'POST', '/groups')).toBe(permissions.whatsapp.manage);
    expect(permissionForRoute('/whatsapp', 'PATCH', '/groups/:id')).toBe(permissions.whatsapp.manage);
  });

  it('keeps the all-agents list private to managers while agent portal reads stay scoped', () => {
    expect(permissionForRoute('/deliveries', 'GET', '/agents')).toBe(permissions.deliveries.manage);
    expect(permissionForRoute('/deliveries', 'POST', '/agents')).toBe(permissions.deliveries.manage);
    expect(permissionForRoute('/agent', 'GET', '/orders')).toBe(permissions.deliveries.read);
  });

  it('separates WhatsApp Control Center read, manage, send, and customer permissions', () => {
    expect(permissionForRoute('/whatsapp', 'GET', '/quick-replies')).toBe(permissions.whatsapp.read);
    expect(permissionForRoute('/whatsapp', 'POST', '/quick-replies')).toBe(permissions.whatsapp.manage);
    expect(permissionForRoute('/whatsapp', 'PATCH', '/quick-replies/:id')).toBe(permissions.whatsapp.manage);
    expect(permissionForRoute('/whatsapp', 'GET', '/threads/:id/notes')).toBe(permissions.whatsapp.read);
    expect(permissionForRoute('/whatsapp', 'POST', '/threads/:id/notes')).toBe(permissions.whatsapp.manage);
    expect(permissionForRoute('/whatsapp', 'PATCH', '/threads/:id/status')).toBe(permissions.whatsapp.manage);
    expect(permissionForRoute('/whatsapp', 'POST', '/threads/:id/attachments')).toBe(permissions.whatsapp.send);
    expect(permissionForRoute('/whatsapp', 'GET', '/templates/list')).toBe(permissions.whatsapp.read);
    expect(permissionForRoute('/whatsapp', 'POST', '/templates/sync')).toBe(permissions.whatsapp.manage);
    expect(permissionForRoute('/whatsapp', 'PUT', '/templates/status-mappings')).toBe(permissions.whatsapp.manage);
    expect(permissionForRoute('/whatsapp', 'POST', '/templates/test-send')).toBe(permissions.whatsapp.send);
    expect(permissionForRoute('/whatsapp', 'POST', '/automation/keyword-triggers')).toBe(permissions.whatsapp.manage);
    expect(permissionForRoute('/whatsapp', 'GET', '/automation')).toBe(permissions.whatsapp.read);
    expect(permissionForRoute('/whatsapp', 'POST', '/events/:id/reprocess')).toBe(permissions.whatsapp.manage);
    expect(permissionForRoute('/whatsapp', 'POST', '/messages/:id/reprocess')).toBe(permissions.whatsapp.send);
    expect(permissionForRoute('/whatsapp', 'POST', '/threads/:id/customer/create')).toBe(permissions.customers.create);
    expect(permissionForRoute('/whatsapp', 'GET', '/health')).toBe(permissions.whatsapp.read);
    expect(permissionForRoute('/whatsapp', 'DELETE', '/health')).toBeUndefined();
  });
});

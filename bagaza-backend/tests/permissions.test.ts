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
    expect(permissionForRoute('/whatsapp', 'POST', '/groups')).toBe(permissions.whatsapp.manage);
    expect(permissionForRoute('/whatsapp', 'PATCH', '/groups/:id')).toBe(permissions.whatsapp.manage);
  });
});

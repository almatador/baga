export const permissions = {
  products: {
    read: 'products.read',
    create: 'products.create',
    update: 'products.update',
    delete: 'products.delete',
    images: 'products.images.manage',
  },
  categories: {
    read: 'categories.read',
    create: 'categories.create',
    update: 'categories.update',
    delete: 'categories.delete',
  },
  customers: {
    read: 'customers.read',
    create: 'customers.create',
    update: 'customers.update',
    delete: 'customers.delete',
  },
  inventory: {
    read: 'inventory.read',
    adjust: 'inventory.adjust',
  },
  orders: {
    read: 'orders.read',
    create: 'orders.create',
    updateStatus: 'orders.update_status',
  },
  reservations: {
    read: 'reservations.read',
    create: 'reservations.create',
    update: 'reservations.update',
  },
  suppliers: {
    read: 'suppliers.read',
    manage: 'suppliers.manage',
    paymentsCreate: 'supplier_payments.create',
  },
  invoices: {
    read: 'invoices.read',
    create: 'invoices.create',
    update: 'invoices.update',
  },
  conversations: {
    read: 'conversations.read',
    write: 'conversations.write',
  },
  whatsapp: {
    read: 'whatsapp.read',
    send: 'whatsapp.send',
    manage: 'whatsapp.manage',
  },
  distribution: {
    read: 'distribution.read',
    manage: 'distribution.manage',
  },
  settings: {
    read: 'settings.read',
    manage: 'settings.manage',
  },
  analytics: {
    read: 'analytics.read',
  },
  users: {
    manage: 'users.manage',
  },
} as const;

export type Permission = string;

export function permissionForRoute(prefix: string, method: string, routePath: string): Permission | undefined {
  const verb = method.toUpperCase();

  if (prefix === '/products') {
    if (routePath.includes('/images')) {
      return verb === 'POST' || verb === 'DELETE'
        ? permissions.products.images
        : undefined;
    }
    if (verb === 'GET') return permissions.products.read;
    if (verb === 'POST') return permissions.products.create;
    if (verb === 'PATCH') return permissions.products.update;
    if (verb === 'DELETE') return permissions.products.delete;
    return undefined;
  }

  if (prefix === '/categories') return crudPermission(verb, permissions.categories);
  if (prefix === '/customers') return crudPermission(verb, permissions.customers);

  if (prefix === '/inventory') {
    if (verb === 'GET') return permissions.inventory.read;
    if (verb === 'PATCH') return permissions.inventory.adjust;
    return undefined;
  }

  if (prefix === '/orders') {
    if (verb === 'GET') return permissions.orders.read;
    if (verb === 'POST') return permissions.orders.create;
    if (verb === 'PATCH') return permissions.orders.updateStatus;
    return undefined;
  }

  if (prefix === '/reservations') return crudPermission(verb, permissions.reservations);

  if (prefix === '/suppliers') {
    if (verb === 'GET') return permissions.suppliers.read;
    if (verb === 'POST' && routePath.includes('/payments')) {
      return permissions.suppliers.paymentsCreate;
    }
    if (verb === 'POST' || verb === 'PATCH') return permissions.suppliers.manage;
    return undefined;
  }

  if (prefix === '/invoices') return crudPermission(verb, permissions.invoices);

  if (prefix === '/conversations') {
    if (verb === 'GET') return permissions.conversations.read;
    if (verb === 'POST' || verb === 'PUT') return permissions.conversations.write;
    return undefined;
  }

  if (prefix === '/whatsapp') {
    if (verb === 'GET') return permissions.whatsapp.read;
    if (verb === 'POST' && routePath.includes('/messages')) return permissions.whatsapp.send;
    if (
      (verb === 'POST' && routePath.includes('/groups')) ||
      (verb === 'PATCH' && routePath.includes('/groups/'))
    ) {
      return permissions.whatsapp.manage;
    }
    return undefined;
  }

  if (prefix === '/distribution') {
    if (verb === 'GET') return permissions.distribution.read;
    if (verb === 'POST' || verb === 'PATCH') return permissions.distribution.manage;
    return undefined;
  }

  if (prefix === '/settings') {
    if (verb === 'GET') return permissions.settings.read;
    if (verb === 'PUT') return permissions.settings.manage;
    return undefined;
  }

  if (prefix === '/analytics') {
    return verb === 'GET' ? permissions.analytics.read : undefined;
  }

  return undefined;
}

function crudPermission(
  method: string,
  set: { read: string; create: string; update: string; delete?: string },
): Permission | undefined {
  if (method === 'GET') return set.read;
  if (method === 'POST') return set.create;
  if (method === 'PATCH' || method === 'PUT') return set.update;
  if (method === 'DELETE') return set.delete;
  return undefined;
}



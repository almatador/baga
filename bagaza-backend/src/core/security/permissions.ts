export const permissions = {
  products: {
    read: 'products.read',
    create: 'products.create',
    update: 'products.update',
    delete: 'products.delete',
    images: 'products.images.manage',
    publish: 'products.publish',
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
    update: 'orders.update',
    updateStatus: 'orders.update_status',
    approve: 'orders.approve',
    cancel: 'orders.cancel',
    assign: 'orders.assign',
    supplier: 'orders.supplier',
    overridePrice: 'orders.override_price',
    return: 'orders.return',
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
  deliveries: {
    read: 'deliveries.read',
    update: 'deliveries.update',
    manage: 'deliveries.manage',
  },
  settlements: {
    read: 'settlements.read',
    manage: 'settlements.manage',
  },
  finance: {
    read: 'finance.read',
  },
  settings: {
    read: 'settings.read',
    manage: 'settings.manage',
  },
  analytics: {
    read: 'analytics.read',
  },
  notifications: {
    read: 'notifications.read',
    manage: 'notifications.manage',
  },
  payments: {
    read: 'payments.read',
    manage: 'payments.manage',
  },
  users: {
    manage: 'users.manage',
  },
} as const;

type PermissionSet = Record<string, string>;

export type Permission =
  | (typeof permissions)[keyof typeof permissions][keyof (typeof permissions)[keyof typeof permissions]];

/** Flattened list — used by the seeder. */
export function allPermissionNames(): string[] {
  const names = new Set<string>();
  for (const group of Object.values(permissions) as PermissionSet[]) {
    for (const name of Object.values(group)) names.add(name);
  }
  return [...names].sort();
}

/**
 * Single source of truth: which permission does (prefix, method, path) require?
 * Returning `undefined` means "this route is not permitted to anyone" — deny by default.
 */
export function permissionForRoute(
  prefix: string,
  method: string,
  routePath: string,
): string | undefined {
  const verb = method.toUpperCase();
  const path = routePath.toLowerCase();

  if (prefix === '/products') {
    if (path.includes('/images')) {
      return verb === 'POST' || verb === 'DELETE' ? permissions.products.images : undefined;
    }
    if (path.includes('/publish')) return permissionOnly(verb === 'POST', permissions.products.publish);
    if (path.includes('/variants')) {
      if (verb === 'GET') return permissions.products.read;
      if (verb === 'POST' || verb === 'PATCH' || verb === 'PUT' || verb === 'DELETE') {
        return permissions.products.update;
      }
      return undefined;
    }
    if (verb === 'GET') return permissions.products.read;
    if (verb === 'POST') return permissions.products.create;
    if (verb === 'PATCH' || verb === 'PUT') return permissions.products.update;
    if (verb === 'DELETE') return permissions.products.delete;
    return undefined;
  }

  if (prefix === '/categories') return crudPermission(verb, permissions.categories);
  if (prefix === '/customers') return crudPermission(verb, permissions.customers);

  if (prefix === '/inventory') {
    if (path.includes('/movements')) {
      if (verb === 'GET') return permissions.inventory.read;
      if (verb === 'POST') return permissions.inventory.adjust;
      return undefined;
    }
    if (verb === 'GET') return permissions.inventory.read;
    if (verb === 'PATCH' || verb === 'PUT' || verb === 'POST') return permissions.inventory.adjust;
    return undefined;
  }

  if (prefix === '/orders') {
    if (path.endsWith('/approve')) return permissionOnly(verb === 'POST', permissions.orders.approve);
    if (path.endsWith('/cancel')) return permissionOnly(verb === 'POST', permissions.orders.cancel);
    if (path.endsWith('/return')) return permissionOnly(verb === 'POST', permissions.orders.return);
    if (path.endsWith('/returns')) return permissionOnly(verb === 'GET', permissions.orders.read);
    if (path.endsWith('/assign')) return permissionOnly(verb === 'POST', permissions.orders.assign);
    if (path.endsWith('/supplier-link')) {
      return permissionOnly(verb === 'GET', permissions.orders.supplier);
    }
    if (path.endsWith('/dispatch')) {
      return permissionOnly(verb === 'POST', permissions.orders.updateStatus);
    }
    if (path.includes('supplier-request') || path.includes('supplier-response')) {
      return permissionOnly(verb === 'POST', permissions.orders.supplier);
    }
    if (path.endsWith('/items')) {
      return verb === 'GET' ? permissions.orders.read : permissions.orders.update;
    }
    if (verb === 'GET') return permissions.orders.read;
    if (verb === 'POST') return permissions.orders.create;
    if (verb === 'PATCH' || verb === 'PUT') return permissions.orders.update;
    return undefined;
  }

  if (prefix === '/reservations') return crudPermission(verb, permissions.reservations);

  if (prefix === '/suppliers') {
    if (verb === 'GET') return permissions.suppliers.read;
    if (verb === 'POST' && path.includes('/payments')) return permissions.suppliers.paymentsCreate;
    if (verb === 'PATCH' && path.endsWith('/status')) return permissions.suppliers.manage;
    if (verb === 'POST' || verb === 'PATCH' || verb === 'PUT') return permissions.suppliers.manage;
    if (verb === 'DELETE' && path.includes('/products')) return permissions.suppliers.manage;
    return undefined;
  }

  if (prefix === '/invoices') return crudPermission(verb, permissions.invoices);

  if (prefix === '/conversations') {
    if (verb === 'GET') return permissions.conversations.read;
    if (verb === 'POST' || verb === 'PUT' || verb === 'PATCH') return permissions.conversations.write;
    return undefined;
  }

  if (prefix === '/whatsapp') {
    if (path === '/connection' || path.startsWith('/connection/')) {
      return verb === 'GET' ? permissions.whatsapp.read : permissions.whatsapp.manage;
    }
    if (path.includes('/threads/') && path.endsWith('/orders')) {
      return permissionOnly(verb === 'POST', permissions.orders.create);
    }
    if (path.includes('/threads/') && path.endsWith('/customer')) {
      return permissionOnly(verb === 'POST', permissions.customers.update);
    }
    if (verb === 'POST' && path.includes('/threads/') && path.endsWith('/customer/create')) {
      return permissions.customers.create;
    }
    if (path.includes('/threads/') && path.endsWith('/read')) {
      return permissionOnly(verb === 'POST', permissions.whatsapp.read);
    }
    if (path.includes('/threads/') && path.endsWith('/attachments')) {
      return permissionOnly(verb === 'POST', permissions.whatsapp.send);
    }
    if (path.includes('/threads/') && path.endsWith('/notes')) {
      return verb === 'GET' ? permissions.whatsapp.read : permissions.whatsapp.manage;
    }
    if (path.includes('/threads/') && path.includes('/notes/')) {
      return verb === 'DELETE' ? permissions.whatsapp.manage : undefined;
    }
    if (path.includes('/threads/') && path.endsWith('/status')) {
      return permissionOnly(verb === 'PATCH', permissions.whatsapp.manage);
    }
    if (path === '/templates/test-send') {
      return permissionOnly(verb === 'POST', permissions.whatsapp.send);
    }
    if (path === '/templates/status-mappings') {
      if (verb === 'GET') return permissions.whatsapp.read;
      if (verb === 'PUT') return permissions.whatsapp.manage;
      return undefined;
    }
    if (verb === 'POST' && path === '/templates/sync') return permissions.whatsapp.manage;
    if (path === '/templates/local' || path.startsWith('/templates/local/')) {
      if (verb === 'GET') return permissions.whatsapp.read;
      if (verb === 'POST' || verb === 'PATCH' || verb === 'PUT' || verb === 'DELETE') {
        return permissions.whatsapp.manage;
      }
      return undefined;
    }
    if (path === '/health' || path === '/templates/list') {
      return verb === 'GET' ? permissions.whatsapp.read : undefined;
    }
    if (path === '/automation' || path.startsWith('/automation/')) {
      if (verb === 'GET') return permissions.whatsapp.read;
      if (verb === 'POST' || verb === 'PATCH' || verb === 'PUT' || verb === 'DELETE') {
        return permissions.whatsapp.manage;
      }
      return undefined;
    }
    if (path === '/quick-replies' || path.startsWith('/quick-replies/')) {
      if (verb === 'GET') return permissions.whatsapp.read;
      if (verb === 'POST' || verb === 'PATCH' || verb === 'PUT' || verb === 'DELETE') {
        return permissions.whatsapp.manage;
      }
      return undefined;
    }
    if (path.startsWith('/events/') && path.endsWith('/reprocess')) {
      return permissionOnly(verb === 'POST', permissions.whatsapp.manage);
    }
    if (path.startsWith('/messages/') && path.endsWith('/reprocess')) {
      return permissionOnly(verb === 'POST', permissions.whatsapp.send);
    }
    if (verb === 'POST' && path.includes('/messages')) return permissions.whatsapp.send;
    if (verb === 'GET') return permissions.whatsapp.read;
    if (verb === 'POST' || verb === 'PATCH' || verb === 'PUT' || verb === 'DELETE') {
      return permissions.whatsapp.manage;
    }
    return undefined;
  }

  if (prefix === '/distribution') {
    if (verb === 'GET') return permissions.distribution.read;
    if (verb === 'POST' || verb === 'PATCH' || verb === 'PUT') return permissions.distribution.manage;
    return undefined;
  }

  // Admin view of deliveries
  if (prefix === '/deliveries') {
    // Admin listings include every courier and delivery. Agents must use the
    // separately scoped /agent routes, which derive identity from the token.
    if (verb === 'GET') return permissions.deliveries.manage;
    return permissions.deliveries.manage;
  }

  // Delivery agent portal — same permissions, scoped to the agent on the server
  if (prefix === '/agent') {
    if (verb === 'GET') return permissions.deliveries.read;
    return permissions.deliveries.update;
  }

  if (prefix === '/settlements') {
    if (verb === 'GET') return permissions.settlements.read;
    return permissions.settlements.manage;
  }

  if (prefix === '/finance') {
    return verb === 'GET' ? permissions.finance.read : undefined;
  }

  if (prefix === '/notifications') {
    if (verb === 'GET') return permissions.notifications.read;
    return permissions.notifications.manage;
  }

  if (prefix === '/payments') {
    if (verb === 'GET') return permissions.payments.read;
    return permissions.payments.manage;
  }

  if (prefix === '/users') {
    return permissions.users.manage;
  }

  if (prefix === '/settings') {
    if (verb === 'GET') return permissions.settings.read;
    if (verb === 'PUT' || verb === 'POST' || verb === 'PATCH') return permissions.settings.manage;
    return undefined;
  }

  if (prefix === '/analytics' || prefix === '/dashboard') {
    return verb === 'GET' ? permissions.analytics.read : undefined;
  }

  // AI Product Studio writes product images, so it reuses product permissions
  // instead of a new permission that would require reseeding every database.
  if (prefix === '/ai') {
    return verb === 'GET' ? permissions.products.read : permissions.products.images;
  }

  return undefined;
}

function permissionOnly(condition: boolean, permission: string): string | undefined {
  return condition ? permission : undefined;
}

function crudPermission(
  method: string,
  set: { read: string; create: string; update: string; delete?: string },
): string | undefined {
  if (method === 'GET') return set.read;
  if (method === 'POST') return set.create;
  if (method === 'PATCH' || method === 'PUT') return set.update;
  if (method === 'DELETE') return set.delete;
  return undefined;
}

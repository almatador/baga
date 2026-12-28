import { describe, expect, it } from 'vitest';
import {
  resolveMetaWebhookTenant,
  type WhatsAppConnectionRoute,
} from '../src/domains/whatsapp/services/webhook-routing.js';

const routes: WhatsAppConnectionRoute[] = [
  {
    id: 'conn-1',
    tenantId: 11n,
    provider: 'meta-cloud-api',
    wabaId: '1001',
    phoneNumberId: '2001',
    status: 'active',
  },
  {
    id: 'conn-2',
    tenantId: 22n,
    provider: 'meta-cloud-api',
    wabaId: '1001',
    phoneNumberId: '2002',
    status: 'active',
  },
  {
    id: 3n,
    tenantId: 33n,
    provider: 'meta-cloud-api',
    wabaId: '3001',
    phoneNumberId: '3003',
    status: 'disabled',
  },
  {
    id: 'conn-pending',
    tenantId: 44n,
    provider: 'meta-cloud-api',
    wabaId: '4001',
    phoneNumberId: '4004',
    status: 'pending',
  },
];

describe('WhatsApp webhook routing policy', () => {
  it('resolves the tenant from WABA and phone number ids only', () => {
    expect(resolveMetaWebhookTenant(routes, { wabaId: '1001', phoneNumberId: '2001' })).toEqual({
      status: 'resolved',
      tenantId: 11n,
      connectionId: 'conn-1',
      wabaId: '1001',
      phoneNumberId: '2001',
    });
    expect(resolveMetaWebhookTenant(routes, { wabaId: '1001', phoneNumberId: '2002' })).toEqual({
      status: 'resolved',
      tenantId: 22n,
      connectionId: 'conn-2',
      wabaId: '1001',
      phoneNumberId: '2002',
    });
  });

  it('never uses the sender phone number or message content to select a tenant', () => {
    const sharedSender = '966500000000';
    const first = resolveMetaWebhookTenant(routes, {
      wabaId: '1001',
      phoneNumberId: '2001',
      senderPhone: sharedSender,
    } as { wabaId: string; phoneNumberId: string });
    const second = resolveMetaWebhookTenant(routes, {
      wabaId: '1001',
      phoneNumberId: '2002',
      senderPhone: sharedSender,
      text: 'same customer message',
    } as { wabaId: string; phoneNumberId: string });

    expect(first.status === 'resolved' && first.tenantId).toBe(11n);
    expect(second.status === 'resolved' && second.tenantId).toBe(22n);
    expect(resolveMetaWebhookTenant(routes, { wabaId: '1001', phoneNumberId: sharedSender })).toEqual({
      status: 'not_found',
    });
  });

  it('fails closed on missing or malformed metadata', () => {
    for (const metadata of [
      undefined,
      null,
      {},
      { wabaId: '1001' },
      { phoneNumberId: '2001' },
      { wabaId: null, phoneNumberId: '2001' },
      { wabaId: '1001', phoneNumberId: 'abc' },
      { wabaId: ' 1001', phoneNumberId: '2001' },
      { wabaId: '1001', phoneNumberId: '2001 ' },
      { wabaId: '1001', phoneNumberId: '' },
      { wabaId: '1'.repeat(33), phoneNumberId: '2001' },
      { wabaId: 1001, phoneNumberId: 2001 },
    ]) {
      expect(
        resolveMetaWebhookTenant(routes, metadata as { wabaId?: string; phoneNumberId?: string }),
      ).toEqual({ status: 'invalid_metadata' });
    }
  });

  it('reports unknown pairs as not found', () => {
    expect(resolveMetaWebhookTenant(routes, { wabaId: '1001', phoneNumberId: '9999' })).toEqual({
      status: 'not_found',
    });
    expect(resolveMetaWebhookTenant([], { wabaId: '1001', phoneNumberId: '2001' })).toEqual({
      status: 'not_found',
    });
  });

  it('rejects disabled and pending connections', () => {
    expect(resolveMetaWebhookTenant(routes, { wabaId: '3001', phoneNumberId: '3003' })).toEqual({
      status: 'disabled',
    });
    expect(resolveMetaWebhookTenant(routes, { wabaId: '4001', phoneNumberId: '4004' })).toEqual({
      status: 'disabled',
    });
  });

  it('fails closed on duplicate or invalid route registrations', () => {
    const duplicateActive = [
      ...routes,
      {
        id: 'conn-dup',
        tenantId: 55n,
        provider: 'meta-cloud-api' as const,
        wabaId: '1001',
        phoneNumberId: '2001',
        status: 'active' as const,
      },
    ];
    expect(resolveMetaWebhookTenant(duplicateActive, { wabaId: '1001', phoneNumberId: '2001' })).toEqual({
      status: 'ambiguous',
    });

    const activeAndDisabled = [
      ...routes,
      {
        id: 'conn-disabled-dup',
        tenantId: 66n,
        provider: 'meta-cloud-api' as const,
        wabaId: '1001',
        phoneNumberId: '2001',
        status: 'disabled' as const,
      },
    ];
    expect(
      resolveMetaWebhookTenant(activeAndDisabled, { wabaId: '1001', phoneNumberId: '2001' }),
    ).toEqual({ status: 'ambiguous' });

    const invalidTenant = [
      {
        id: 'conn-bad-tenant',
        tenantId: 0n,
        provider: 'meta-cloud-api' as const,
        wabaId: '7001',
        phoneNumberId: '7007',
        status: 'active' as const,
      },
    ];
    expect(resolveMetaWebhookTenant(invalidTenant, { wabaId: '7001', phoneNumberId: '7007' })).toEqual({
      status: 'ambiguous',
    });
  });

  it('ignores non-Meta provider routes', () => {
    const baileysRoute: WhatsAppConnectionRoute = {
      id: 'legacy-session',
      tenantId: 77n,
      provider: 'baileys',
      wabaId: '8001',
      phoneNumberId: '8008',
      status: 'active',
    };
    expect(resolveMetaWebhookTenant([baileysRoute], { wabaId: '8001', phoneNumberId: '8008' })).toEqual({
      status: 'not_found',
    });
    expect(
      resolveMetaWebhookTenant([baileysRoute, ...routes], { wabaId: '1001', phoneNumberId: '2001' }),
    ).toEqual({
      status: 'resolved',
      tenantId: 11n,
      connectionId: 'conn-1',
      wabaId: '1001',
      phoneNumberId: '2001',
    });
  });
});

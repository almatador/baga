import { describe, expect, it } from 'vitest';
import {
  approvedTemplatesFromEnv,
  isWithinWhatsAppServiceWindow,
  jidFromPhone,
} from '../src/domains/whatsapp/services/outbox.service.js';
import { shouldRecordOutboundDelivery } from '../src/domains/whatsapp/services/inbound.service.js';
import { buildCustomerStatusMessage } from '../src/domains/notifications/services/customer-messages.service.js';

describe('whatsapp outbox', () => {
  it('builds a WhatsApp JID from an international phone', () => {
    expect(jidFromPhone('+201012345678')).toBe('201012345678@s.whatsapp.net');
    expect(jidFromPhone('2010 1234 5678')).toBe('201012345678@s.whatsapp.net');
  });

  it('refuses numbers that cannot be reached', () => {
    expect(jidFromPhone('')).toBeNull();
    expect(jidFromPhone('12345')).toBeNull();
  });
});

describe('WhatsApp simulation delivery status', () => {
  it('does not persist a simulated reply as a real provider delivery', () => {
    expect(shouldRecordOutboundDelivery(true)).toBe(false);
    expect(shouldRecordOutboundDelivery(false)).toBe(true);
  });
});

describe('WhatsApp template and service-window policy', () => {
  it('accepts only well-formed explicitly configured template names and locales', () => {
    expect(approvedTemplatesFromEnv('order_update:ar_EG,invalid name:ar_EG,valid_template:bad_locale'))
      .toEqual([{ name: 'order_update', language: 'ar_EG' }]);
  });

  it('allows free-form text only during the 24-hour customer service window', () => {
    const now = new Date('2026-01-02T12:00:00.000Z');
    expect(isWithinWhatsAppServiceWindow(new Date('2026-01-01T12:00:01.000Z'), now)).toBe(true);
    expect(isWithinWhatsAppServiceWindow(new Date('2026-01-01T12:00:00.000Z'), now)).toBe(false);
    expect(isWithinWhatsAppServiceWindow(null, now)).toBe(false);
  });
});

describe('customer status messages', () => {
  it('includes the order number and total in the confirmation', () => {
    const message = buildCustomerStatusMessage('confirmed', {
      id: 7,
      orderNumber: 'BGZ-000007',
      total: '500.00',
    });

    expect(message).toContain('BGZ-000007');
    expect(message).toContain('500.00');
  });

  it('uses the database id when the order number is missing', () => {
    const message = buildCustomerStatusMessage('preparing', {
      id: 42,
      orderNumber: null,
      total: null,
    });

    expect(message).toContain('42');
  });

  it('stays silent for statuses the customer should not hear about', () => {
    expect(
      buildCustomerStatusMessage('awaiting_supplier', {
        id: 7,
        orderNumber: 'BGZ-000007',
        total: '500.00',
      }),
    ).toBeNull();
  });
});

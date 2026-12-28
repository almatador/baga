import { createHmac } from 'node:crypto';
import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { persistMetaInboxEventsMock, writeAuditMock } = vi.hoisted(() => ({
  persistMetaInboxEventsMock: vi.fn(),
  writeAuditMock: vi.fn(),
}));

vi.mock('../src/domains/whatsapp/services/inbox.service.js', () => ({
  persistMetaInboxEvents: persistMetaInboxEventsMock,
}));
vi.mock('../src/core/audit/index.js', () => ({ writeAudit: writeAuditMock }));

import { registerMetaWebhookRoutes } from '../src/domains/whatsapp/routes/meta-webhook.routes.js';

const WABA_ID = '1170837737909809';
const PHONE_NUMBER_ID = '608877835643310';

function configureWebhook() {
  process.env.WHATSAPP_META_ENABLED = 'true';
  process.env.WHATSAPP_META_APP_SECRET = 'test-app-secret';
  process.env.WHATSAPP_META_WABA_ID = WABA_ID;
  process.env.WHATSAPP_META_PHONE_NUMBER_ID = PHONE_NUMBER_ID;
}

function signWebhookPayload(payload: string): string {
  return `sha256=${createHmac('sha256', 'test-app-secret').update(payload).digest('hex')}`;
}

describe('Meta WhatsApp webhook', () => {
  afterEach(() => {
    vi.clearAllMocks();
    delete process.env.WHATSAPP_META_ENABLED;
    delete process.env.WHATSAPP_META_VERIFY_TOKEN;
    delete process.env.WHATSAPP_META_APP_SECRET;
    delete process.env.META_WEBHOOK_VERIFY_TOKEN;
    delete process.env.META_APP_SECRET;
    delete process.env.WHATSAPP_META_WABA_ID;
    delete process.env.WHATSAPP_META_PHONE_NUMBER_ID;
  });

  it('accepts the shorter local Meta variable names for webhook verification', async () => {
    process.env.WHATSAPP_META_ENABLED = 'true';
    process.env.META_WEBHOOK_VERIFY_TOKEN = 'alias-verify-token';
    const app = Fastify();
    await app.register(registerMetaWebhookRoutes, { prefix: '/webhooks' });

    const response = await app.inject({
      method: 'GET',
      url: '/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=alias-verify-token&hub.challenge=challenge-alias',
    });

    expect(response.statusCode).toBe(200);
    expect(response.body).toBe('challenge-alias');
    await app.close();
  });

  it('verifies the subscription challenge with the configured token', async () => {
    process.env.WHATSAPP_META_ENABLED = 'true';
    process.env.WHATSAPP_META_VERIFY_TOKEN = 'verify-test-token';
    const app = Fastify();
    await app.register(registerMetaWebhookRoutes, { prefix: '/webhooks' });

    const response = await app.inject({
      method: 'GET',
      url: '/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=verify-test-token&hub.challenge=challenge-123',
    });

    expect(response.statusCode).toBe(200);
    expect(response.body).toBe('challenge-123');
    await app.close();
  });

  it('rejects invalid signatures without persisting webhook content', async () => {
    process.env.WHATSAPP_META_ENABLED = 'true';
    process.env.WHATSAPP_META_APP_SECRET = 'test-app-secret';
    const app = Fastify();
    await app.register(registerMetaWebhookRoutes, { prefix: '/webhooks' });
    const payload = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });

    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/whatsapp',
      payload,
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': `sha256=${'0'.repeat(64)}`,
      },
    });

    expect(response.statusCode).toBe(401);
    expect(persistMetaInboxEventsMock).not.toHaveBeenCalled();
    await app.close();
  });

  it('stores normalized incoming events only after a valid raw-body signature', async () => {
    configureWebhook();
    persistMetaInboxEventsMock.mockResolvedValue(1);
    const app = Fastify();
    await app.register(registerMetaWebhookRoutes, { prefix: '/webhooks' });
    const payload = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{
        id: WABA_ID,
        changes: [{
          field: 'messages',
          value: {
            metadata: { phone_number_id: PHONE_NUMBER_ID },
            messages: [{
              id: 'wamid.incoming-test',
              from: '201012345678',
              timestamp: '1760000000',
              type: 'text',
              text: { body: 'مرحبا' },
            }],
          },
        }],
      }],
    });
    const signature = signWebhookPayload(payload);

    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/whatsapp',
      payload,
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': signature,
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ success: true, accepted: 1, ignored: 0 });
    expect(persistMetaInboxEventsMock).toHaveBeenCalledOnce();
    expect(persistMetaInboxEventsMock.mock.calls[0]?.[0]).toMatchObject([{
      kind: 'message',
      phone: '+201012345678',
      providerMessageId: 'wamid.incoming-test',
      text: 'مرحبا',
    }]);
    await app.close();
  });

  it('ignores payloads from another WABA or phone number, including the Meta test payload, and returns 200', async () => {
    configureWebhook();
    const app = Fastify();
    await app.register(registerMetaWebhookRoutes, { prefix: '/webhooks' });
    const payload = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: WABA_ID,
          changes: [{
            field: 'messages',
            value: {
              metadata: { phone_number_id: '123456123' },
              messages: [{
                id: 'ABGGFlA5Fpa',
                from: '16315551181',
                timestamp: '1504902988',
                type: 'text',
                text: { body: 'this is a text message' },
              }],
            },
          }],
        },
        {
          id: '999999999999999',
          changes: [{
            field: 'messages',
            value: {
              metadata: { phone_number_id: PHONE_NUMBER_ID },
              messages: [{
                id: 'wamid.other-waba',
                from: '201012345678',
                timestamp: '1760000000',
                type: 'text',
                text: { body: 'other WABA' },
              }],
            },
          }],
        },
      ],
    });

    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/whatsapp',
      payload,
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': signWebhookPayload(payload),
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ success: true, accepted: 0, ignored: 2 });
    expect(persistMetaInboxEventsMock).not.toHaveBeenCalled();
    expect(writeAuditMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      details: expect.objectContaining({
        ignoredCount: 2,
        ignoredReasons: { phone_number_id_mismatch: 1, waba_id_mismatch: 1 },
      }),
    }));
    await app.close();
  });

  it('isolates malformed records in a mixed batch and persists valid items', async () => {
    configureWebhook();
    persistMetaInboxEventsMock.mockResolvedValue(1);
    const app = Fastify();
    await app.register(registerMetaWebhookRoutes, { prefix: '/webhooks' });
    const payload = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{
        id: WABA_ID,
        changes: [{
          field: 'messages',
          value: {
            metadata: { phone_number_id: PHONE_NUMBER_ID },
            messages: [
              { id: 'wamid.bad', from: '1234', timestamp: '1760000000', type: 'text', text: { body: 'bad' } },
              { id: 'wamid.good', from: '201012345678', timestamp: '1760000000', type: 'text', text: { body: 'good' } },
            ],
          },
        }],
      }],
    });

    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/whatsapp',
      payload,
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': signWebhookPayload(payload),
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ success: true, accepted: 1, ignored: 1 });
    expect(persistMetaInboxEventsMock).toHaveBeenCalledOnce();
    expect(persistMetaInboxEventsMock.mock.calls[0]?.[0]).toMatchObject([{
      providerMessageId: 'wamid.good',
      text: 'good',
    }]);
    expect(writeAuditMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      details: expect.objectContaining({
        ignoredReasons: { message_parse_failed: 1 },
      }),
    }));
    await app.close();
  });

  it('handles duplicate signed webhook deliveries without double-counting inserts', async () => {
    configureWebhook();
    persistMetaInboxEventsMock.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    const app = Fastify();
    await app.register(registerMetaWebhookRoutes, { prefix: '/webhooks' });
    const payload = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{
        id: WABA_ID,
        changes: [{
          field: 'messages',
          value: {
            metadata: { phone_number_id: PHONE_NUMBER_ID },
            messages: [{
              id: 'wamid.duplicate-test',
              from: '201012345678',
              timestamp: '1760000000',
              type: 'text',
              text: { body: 'مرحبا' },
            }],
          },
        }],
      }],
    });
    const headers = {
      'content-type': 'application/json',
      'x-hub-signature-256': signWebhookPayload(payload),
    };

    const first = await app.inject({ method: 'POST', url: '/webhooks/whatsapp', payload, headers });
    const second = await app.inject({ method: 'POST', url: '/webhooks/whatsapp', payload, headers });

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ success: true, accepted: 1 });
    expect(second.json()).toMatchObject({ success: true, accepted: 1 });
    expect(persistMetaInboxEventsMock).toHaveBeenCalledTimes(2);
    expect(persistMetaInboxEventsMock.mock.calls[0]?.[0]).toEqual(persistMetaInboxEventsMock.mock.calls[1]?.[0]);
    expect(writeAuditMock.mock.calls[0]?.[1]).toMatchObject({ details: { insertedCount: 1 } });
    expect(writeAuditMock.mock.calls[1]?.[1]).toMatchObject({ details: { insertedCount: 0 } });
    await app.close();
  });
});

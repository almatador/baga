import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  createMetaCloudApiProvider,
  createMockWhatsAppProvider,
  metaCloudProviderFromEnv,
  normalizeMetaPhone,
  normalizeMetaWebhook,
  normalizeMetaWebhookDetailed,
  verifyMetaWebhookChallenge,
  verifyMetaWebhookSignature,
} from '../src/domains/whatsapp/providers/meta-cloud-api.js';

const webhookIdentity = {
  wabaId: '1170837737909809',
  phoneNumberId: '608877835643310',
};

const config = {
  accessToken: 'test-token-never-logged',
  phoneNumberId: '1234567890',
  graphVersion: 'v27.0',
};

describe('Meta WhatsApp provider pure/offline contract', () => {
  it('normalizes international numbers without inventing a country code', () => {
    expect(normalizeMetaPhone('+201012345678')).toBe('+201012345678');
    expect(() => normalizeMetaPhone('01012345678')).toThrow();
    expect(() => normalizeMetaPhone('1234')).toThrow();
  });

  it('verifies Meta webhook signatures with HMAC-SHA256 and rejects malformed/tampered values', () => {
    const body = Buffer.from('{"object":"whatsapp_business_account"}');
    const secret = 'test-app-secret';
    const signature = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
    expect(verifyMetaWebhookSignature(body, signature, secret)).toBe(true);
    expect(verifyMetaWebhookSignature(body, signature, 'wrong-secret')).toBe(false);
    expect(verifyMetaWebhookSignature(body, 'sha256=bad', secret)).toBe(false);
  });

  it('validates the webhook challenge token without echoing invalid challenges', () => {
    expect(verifyMetaWebhookChallenge({ mode: 'subscribe', token: 'expected', challenge: '123', expectedToken: 'expected' })).toBe('123');
    expect(verifyMetaWebhookChallenge({ mode: 'subscribe', token: 'wrong', challenge: '123', expectedToken: 'expected' })).toBeNull();
  });

  it('normalizes inbound text and delivery statuses and discards unrelated payload fields', () => {
    const events = normalizeMetaWebhook({
      object: 'whatsapp_business_account',
      unrelated_customer_data: 'discard-me',
      entry: [{
        id: webhookIdentity.wabaId,
        changes: [{
          field: 'messages',
          value: {
            metadata: { phone_number_id: webhookIdentity.phoneNumberId },
            messages: [{ id: 'wamid.in.1', from: '201012345678', timestamp: '1797000000', type: 'text', text: { body: 'Hello' }, context: { id: 'wamid.out.1' } }],
            statuses: [{ id: 'wamid.out.1', recipient_id: '201012345678', timestamp: '1797000001', status: 'delivered', errors: [] }],
          },
        }],
      }],
    }, webhookIdentity);
    expect(events).toEqual([
      {
        kind: 'message', eventKey: 'message:wamid.in.1', phone: '+201012345678',
        providerMessageId: 'wamid.in.1', timestamp: 1797000000, text: 'Hello',
        messageType: 'text', contextMessageId: 'wamid.out.1',
      },
      {
        kind: 'status', eventKey: 'status:wamid.out.1:delivered:1797000001:201012345678',
        providerMessageId: 'wamid.out.1', recipient: '+201012345678', timestamp: 1797000001,
        status: 'delivered', errorCodes: [],
      },
    ]);
    expect(JSON.stringify(events)).not.toContain('discard-me');
  });

  it('ignores payloads for another WABA or phone number, including the Meta test id 123456123', () => {
    const matchingPayload = {
      object: 'whatsapp_business_account',
      entry: [{
        id: webhookIdentity.wabaId,
        changes: [{
          field: 'messages',
          value: {
            metadata: { phone_number_id: webhookIdentity.phoneNumberId },
            messages: [{ id: 'wamid.match', from: '201012345678', timestamp: '1797000000', type: 'text', text: { body: 'ok' } }],
          },
        }],
      }],
    };
    expect(normalizeMetaWebhook(matchingPayload, webhookIdentity)).toHaveLength(1);

    const testPayload = {
      object: 'whatsapp_business_account',
      entry: [{
        id: webhookIdentity.wabaId,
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
      }],
    };
    const testResult = normalizeMetaWebhookDetailed(testPayload, webhookIdentity);
    expect(testResult.events).toEqual([]);
    expect(testResult.ignored).toEqual([
      expect.objectContaining({ reason: 'phone_number_id_mismatch' }),
    ]);

    const otherWabaResult = normalizeMetaWebhookDetailed({
      object: 'whatsapp_business_account',
      entry: [{
        id: '999999999999999',
        changes: [{
          field: 'messages',
          value: {
            metadata: { phone_number_id: webhookIdentity.phoneNumberId },
            messages: [{ id: 'wamid.other', from: '201012345678', timestamp: '1797000000', type: 'text', text: { body: 'other' } }],
          },
        }],
      }],
    }, webhookIdentity);
    expect(otherWabaResult.events).toEqual([]);
    expect(otherWabaResult.ignored).toEqual([
      expect.objectContaining({ reason: 'waba_id_mismatch' }),
    ]);
  });

  it('isolates malformed entries, changes, messages and statuses without dropping valid items', () => {
    const result = normalizeMetaWebhookDetailed({
      object: 'whatsapp_business_account',
      entry: [
        null,
        { id: '999999999999999', changes: [] },
        {
          id: webhookIdentity.wabaId,
          changes: [
            null,
            { field: 'message_template_status_update', value: { event: 'APPROVED' } },
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: webhookIdentity.phoneNumberId },
                messages: [
                  { id: 'bad-phone', from: '1234', timestamp: '1797000000', type: 'text', text: { body: 'bad' } },
                  { id: 'bad-ts', from: '201012345678', timestamp: 'not-a-timestamp', type: 'text', text: { body: 'bad' } },
                  { id: 'wamid.good', from: '201012345678', timestamp: '1797000000', type: 'text', text: { body: 'Good' } },
                ],
                statuses: [
                  { id: 'bad-status', recipient_id: '1234', timestamp: '1797000001', status: 'delivered' },
                  { id: 'wamid.out', recipient_id: '201012345678', timestamp: '1797000001', status: 'delivered' },
                ],
              },
            },
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: '123456123' },
                messages: [{ id: 'wamid.test', from: '16315551181', timestamp: '1504902988', type: 'text', text: { body: 'this is a text message' } }],
              },
            },
          ],
        },
        { id: webhookIdentity.wabaId, changes: 'not-an-array' },
      ],
    }, webhookIdentity);

    expect(result.events.map((event) => event.providerMessageId)).toEqual(['wamid.good', 'wamid.out']);
    expect(result.ignored.map((item) => item.reason)).toEqual(expect.arrayContaining([
      'invalid_entry',
      'waba_id_mismatch',
      'invalid_change',
      'unsupported_field',
      'message_parse_failed',
      'status_parse_failed',
      'phone_number_id_mismatch',
    ]));
    expect(JSON.stringify(result.events)).not.toContain('this is a text message');
  });

  it('rejects only an unsupported top-level webhook envelope', () => {
    expect(() => normalizeMetaWebhook({ object: 'page', entry: [] }, webhookIdentity)).toThrow();
  });

  it('sends the documented text and template shapes to the configured versioned Cloud API endpoint', async () => {
    const fetchMock = vi.fn(async (_input: URL | RequestInfo, _init?: RequestInit) => new Response(
      JSON.stringify({ messages: [{ id: 'wamid.provider.1' }] }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ));
    const provider = createMetaCloudApiProvider(config, fetchMock as typeof fetch);
    await expect(provider.sendText('+201012345678', 'Hello')).resolves.toEqual({ providerMessageId: 'wamid.provider.1' });
    await provider.sendTemplate({ to: '+201012345678', name: 'order_update', language: 'ar_EG' });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const first = fetchMock.mock.calls[0]!;
    expect(first[0]).toBe('https://graph.facebook.com/v27.0/1234567890/messages');
    expect((first[1]?.headers as Record<string, string>).authorization).toBe(`Bearer ${config.accessToken}`);
    expect(JSON.parse(String(first[1]?.body))).toEqual({
      messaging_product: 'whatsapp', to: '201012345678', type: 'text', text: { preview_url: false, body: 'Hello' },
    });
  });

  it('does not expose provider response bodies or secrets in errors', async () => {
    const fetchMock = vi.fn(async () => new Response(
      JSON.stringify({ error: { code: 190, message: 'contains sensitive provider detail' } }),
      { status: 401, headers: { 'content-type': 'application/json' } },
    ));
    const provider = createMetaCloudApiProvider(config, fetchMock as typeof fetch);
    await expect(provider.sendText('+201012345678', 'private text')).rejects.toThrow('Meta WhatsApp request rejected (401; 190).');
    await expect(provider.sendText('+201012345678', 'private text')).rejects.not.toThrow('test-token-never-logged');
  });

  it('keeps the real provider disabled unless explicitly enabled and fully configured', () => {
    const fetchMock = vi.fn();
    expect(metaCloudProviderFromEnv({}, fetchMock as typeof fetch)).toBeNull();
    expect(metaCloudProviderFromEnv({ WHATSAPP_PROVIDER: 'meta-cloud-api', WHATSAPP_META_ENABLED: 'false' }, fetchMock as typeof fetch)).toBeNull();
    expect(() => metaCloudProviderFromEnv({ WHATSAPP_PROVIDER: 'meta-cloud-api', WHATSAPP_META_ENABLED: 'true' }, fetchMock as typeof fetch)).toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('provides an explicitly mock-only adapter for offline provider tests', async () => {
    const records: unknown[] = [];
    const provider = createMockWhatsAppProvider((message) => records.push(message));
    await expect(provider.sendText('+201012345678', 'mock text')).resolves.toEqual({ providerMessageId: 'mock-1' });
    expect(records).toEqual([{ kind: 'text', to: '+201012345678', body: 'mock text' }]);
  });
});

import { readFileSync } from 'node:fs';
import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ZodError } from 'zod';

const { writeAuditMock } = vi.hoisted(() => ({ writeAuditMock: vi.fn() }));

vi.mock('../src/core/audit/index.js', () => ({ writeAudit: writeAuditMock }));

import { registerHelmet } from '../src/core/plugins/helmet.js';
import { registerWhatsappConnectionRoutes } from '../src/domains/whatsapp/routes/connection.routes.js';
import {
  EmbeddedSignupError,
  buildEmbeddedSignupConfig,
  exchangeEmbeddedSignupCode,
  readEmbeddedSignupEnv,
  type EmbeddedSignupConfig,
} from '../src/domains/whatsapp/services/embedded-signup.service.js';

const appId = '1234567890';
const appSecret = 'test-app-secret-never-returned';
const configId = '9876543210';
const wabaId = '111222333444555';
const phoneNumberId = '666777888999000';
const transientToken = 'transient-token-never-returned';
const code = 'embedded-signup-code-1234567890';

const config: EmbeddedSignupConfig = {
  appId,
  appSecret,
  configId,
  graphVersion: 'v27.0',
  wabaId,
  phoneNumberId,
  subscribe: false,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function fullEnv(overrides: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    WHATSAPP_EMBEDDED_SIGNUP_ENABLED: 'true',
    WHATSAPP_META_APP_ID: appId,
    WHATSAPP_META_APP_SECRET: appSecret,
    WHATSAPP_META_CONFIG_ID: configId,
    WHATSAPP_META_GRAPH_VERSION: 'v27.0',
    WHATSAPP_META_WABA_ID: wabaId,
    WHATSAPP_META_PHONE_NUMBER_ID: phoneNumberId,
    ...overrides,
  };
}

function metaFetchMock(options: {
  wabaResponse?: unknown;
  phones?: unknown[];
  subscribeResponse?: unknown;
  tokenResponse?: unknown;
} = {}) {
  return vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/oauth/access_token')) {
      return jsonResponse(options.tokenResponse ?? { access_token: transientToken });
    }
    if (url.pathname.endsWith('/subscribed_apps')) {
      expect(init?.method).toBe('POST');
      return jsonResponse(options.subscribeResponse ?? { success: true });
    }
    if (url.pathname.endsWith('/phone_numbers')) {
      return jsonResponse({ data: options.phones ?? [{ id: phoneNumberId }] });
    }
    if (url.pathname === `/v27.0/${wabaId}`) {
      return jsonResponse(options.wabaResponse ?? { id: wabaId });
    }
    throw new Error(`Unexpected Meta URL: ${url.pathname}`);
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('Embedded Signup configuration', () => {
  it('stays disabled by default and reports missing variables without exposing secrets', () => {
    const readiness = readEmbeddedSignupEnv({});
    expect(readiness).toMatchObject({
      enabled: false,
      ready: false,
      appId: null,
      configId: null,
      graphVersion: 'v27.0',
      metaEnabled: false,
      liveSendEnabled: false,
      subscribe: false,
    });
    expect(readiness.missing).toEqual([
      'WHATSAPP_META_APP_ID',
      'WHATSAPP_META_APP_SECRET',
      'WHATSAPP_META_CONFIG_ID',
    ]);
    expect(buildEmbeddedSignupConfig(fullEnv({ WHATSAPP_EMBEDDED_SIGNUP_ENABLED: 'false' }))).toBeNull();
  });

  it('accepts the shorter Meta variable names used by the local .env', () => {
    const readiness = readEmbeddedSignupEnv({
      WHATSAPP_EMBEDDED_SIGNUP_ENABLED: 'true',
      META_APP_ID: appId,
      META_APP_SECRET: appSecret,
      META_EMBEDDED_SIGNUP_CONFIG_ID: configId,
      META_WEBHOOK_VERIFY_TOKEN: 'verify-token-value',
    });

    expect(readiness).toMatchObject({
      enabled: true,
      ready: true,
      appId,
      configId,
      webhookConfigured: true,
      missing: [],
    });
    const serialized = JSON.stringify(readiness);
    expect(serialized).not.toContain(appSecret);
    expect(serialized).not.toContain('verify-token-value');

    const built = buildEmbeddedSignupConfig({
      WHATSAPP_EMBEDDED_SIGNUP_ENABLED: 'true',
      META_APP_ID: appId,
      META_APP_SECRET: appSecret,
      META_EMBEDDED_SIGNUP_CONFIG_ID: configId,
      WHATSAPP_EMBEDDED_SIGNUP_SUBSCRIBE: 'true',
    });
    expect(built).toEqual({
      appId,
      appSecret,
      configId,
      graphVersion: 'v27.0',
      wabaId: null,
      phoneNumberId: null,
      subscribe: true,
    });
  });

  it('prefers the canonical variable when both spellings exist', () => {
    const readiness = readEmbeddedSignupEnv({
      WHATSAPP_EMBEDDED_SIGNUP_ENABLED: 'true',
      WHATSAPP_META_APP_ID: appId,
      META_APP_ID: '0000000000',
      WHATSAPP_META_APP_SECRET: appSecret,
      META_APP_SECRET: 'other-secret',
      WHATSAPP_META_CONFIG_ID: configId,
      META_EMBEDDED_SIGNUP_CONFIG_ID: '0000000000',
    });
    expect(readiness).toMatchObject({ ready: true, appId, configId });
    expect(readiness.missing).toEqual([]);
  });
});

describe('Embedded Signup server-side exchange', () => {
  it('exchanges the code, verifies WABA and phone ownership, and never returns the token', async () => {
    const fetchMock = metaFetchMock();
    const result = await exchangeEmbeddedSignupCode(
      config,
      { code, wabaId, phoneNumberId },
      fetchMock as unknown as typeof fetch,
    );

    expect(result).toEqual({
      verified: true,
      wabaId,
      phoneNumberId,
      configuredMatch: 'matched',
      subscribed: false,
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const exchangeUrl = new URL(String(fetchMock.mock.calls[0]![0]));
    expect(exchangeUrl.origin).toBe('https://graph.facebook.com');
    expect(exchangeUrl.pathname).toBe('/v27.0/oauth/access_token');
    expect(exchangeUrl.searchParams.get('client_id')).toBe(appId);
    expect(exchangeUrl.searchParams.get('client_secret')).toBe(appSecret);
    expect(exchangeUrl.searchParams.get('code')).toBe(code);

    for (const call of fetchMock.mock.calls.slice(1)) {
      const headers = call[1]?.headers as Record<string, string>;
      expect(headers.authorization).toBe(`Bearer ${transientToken}`);
    }

    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(transientToken);
    expect(serialized).not.toContain(appSecret);
  });

  it('subscribes the app only when explicitly enabled', async () => {
    const fetchMock = metaFetchMock();
    const result = await exchangeEmbeddedSignupCode(
      { ...config, subscribe: true },
      { code, wabaId, phoneNumberId },
      fetchMock as unknown as typeof fetch,
    );

    expect(result.subscribed).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    const subscribeUrl = new URL(String(fetchMock.mock.calls[3]![0]));
    expect(subscribeUrl.pathname).toBe(`/v27.0/${wabaId}/subscribed_apps`);
    expect(fetchMock.mock.calls[3]![1]?.method).toBe('POST');
  });

  it('rejects a WABA that the exchanged token does not own', async () => {
    const fetchMock = metaFetchMock({ wabaResponse: { id: '999999999999999' } });
    await expect(
      exchangeEmbeddedSignupCode(config, { code, wabaId, phoneNumberId }, fetchMock as unknown as typeof fetch),
    ).rejects.toMatchObject({ code: 'META_WABA_VERIFICATION_FAILED', statusCode: 502 });
  });

  it('rejects a phone number that is not listed under the verified WABA', async () => {
    const fetchMock = metaFetchMock({ phones: [{ id: '999999999999999' }] });
    const error = await exchangeEmbeddedSignupCode(
      config,
      { code, wabaId, phoneNumberId },
      fetchMock as unknown as typeof fetch,
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(EmbeddedSignupError);
    expect(error).toMatchObject({ code: 'META_PHONE_VERIFICATION_FAILED', statusCode: 502 });
    expect(String((error as Error).message)).not.toContain(transientToken);
    expect(String((error as Error).message)).not.toContain(appSecret);
  });

  it('does not treat a non-success subscription response as verified', async () => {
    const fetchMock = metaFetchMock({ subscribeResponse: { success: false } });
    await expect(
      exchangeEmbeddedSignupCode(
        { ...config, subscribe: true },
        { code, wabaId, phoneNumberId },
        fetchMock as unknown as typeof fetch,
      ),
    ).rejects.toMatchObject({ code: 'META_SUBSCRIPTION_FAILED' });
  });

  it('fails closed when Meta rejects the code or returns no token', async () => {
    const rejected = metaFetchMock({ tokenResponse: { error: { message: 'bad code' } } });
    await expect(
      exchangeEmbeddedSignupCode(config, { code, wabaId, phoneNumberId }, rejected as unknown as typeof fetch),
    ).rejects.toMatchObject({ code: 'META_CODE_EXCHANGE_FAILED' });

    const empty = metaFetchMock({ tokenResponse: {} });
    await expect(
      exchangeEmbeddedSignupCode(config, { code, wabaId, phoneNumberId }, empty as unknown as typeof fetch),
    ).rejects.toMatchObject({ code: 'META_CODE_EXCHANGE_FAILED' });
  });

  it('maps network failures to a stable error without leaking the URL or secret', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error(`connect ECONNREFUSED ${appSecret}`);
    });
    const error = await exchangeEmbeddedSignupCode(
      config,
      { code, wabaId, phoneNumberId },
      fetchMock as unknown as typeof fetch,
    ).catch((caught: unknown) => caught);

    expect(error).toMatchObject({ code: 'META_CODE_EXCHANGE_FAILED_NETWORK', statusCode: 502 });
    expect(String((error as Error).message)).not.toContain(appSecret);
  });

  it('reports configured identifier mismatches and unconfigured servers', async () => {
    const fetchMock = metaFetchMock();
    const mismatch = await exchangeEmbeddedSignupCode(
      { ...config, phoneNumberId: '123123123123123' },
      { code, wabaId, phoneNumberId },
      fetchMock as unknown as typeof fetch,
    );
    expect(mismatch.configuredMatch).toBe('mismatch');

    const unconfigured = await exchangeEmbeddedSignupCode(
      { ...config, wabaId: null, phoneNumberId: null },
      { code, wabaId, phoneNumberId },
      metaFetchMock() as unknown as typeof fetch,
    );
    expect(unconfigured.configuredMatch).toBe('not_configured');
  });
});

describe('WhatsApp connection routes', () => {
  async function routeApp() {
    const app = Fastify();
    app.setErrorHandler((error, _request, reply) => {
      if (error instanceof ZodError) {
        reply.code(400).send({
          success: false,
          error: { code: 'VALIDATION_ERROR', message: 'Invalid request' },
        });
        return;
      }
      const known = error as Error & { statusCode?: number; code?: string };
      reply.code(known.statusCode ?? 500).send({
        success: false,
        error: { code: known.code ?? 'ERROR', message: known.message },
      });
    });
    await app.register(registerWhatsappConnectionRoutes, { prefix: '/whatsapp' });
    return app;
  }

  it('reports disabled readiness by default and never returns the App Secret', async () => {
    const app = await routeApp();
    const response = await app.inject({ method: 'GET', url: '/whatsapp/connection' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toMatchObject({
      success: true,
      data: { enabled: false, ready: false, appId: null, configId: null },
    });
    await app.close();
  });

  it('refuses to exchange while the feature flag is off', async () => {
    vi.stubEnv('WHATSAPP_META_APP_ID', appId);
    vi.stubEnv('WHATSAPP_META_APP_SECRET', appSecret);
    vi.stubEnv('WHATSAPP_META_CONFIG_ID', configId);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const app = await routeApp();

    const response = await app.inject({
      method: 'POST',
      url: '/whatsapp/connection/exchange',
      payload: { code, waba_id: wabaId, phone_number_id: phoneNumberId },
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ error: { code: 'EMBEDDED_SIGNUP_DISABLED' } });
    expect(fetchMock).not.toHaveBeenCalled();
    await app.close();
  });

  it('exchanges a valid code through the protected route and audits without secrets', async () => {
    vi.stubEnv('WHATSAPP_EMBEDDED_SIGNUP_ENABLED', 'true');
    vi.stubEnv('WHATSAPP_META_APP_ID', appId);
    vi.stubEnv('WHATSAPP_META_APP_SECRET', appSecret);
    vi.stubEnv('WHATSAPP_META_CONFIG_ID', configId);
    vi.stubEnv('WHATSAPP_META_GRAPH_VERSION', 'v27.0');
    vi.stubEnv('WHATSAPP_META_WABA_ID', wabaId);
    vi.stubEnv('WHATSAPP_META_PHONE_NUMBER_ID', phoneNumberId);
    const fetchMock = metaFetchMock();
    vi.stubGlobal('fetch', fetchMock);
    const app = await routeApp();

    const response = await app.inject({
      method: 'POST',
      url: '/whatsapp/connection/exchange',
      payload: { code, waba_id: wabaId, phone_number_id: phoneNumberId },
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toEqual({
      success: true,
      data: {
        verified: true,
        wabaId,
        phoneNumberId,
        configuredMatch: 'matched',
        subscribed: false,
      },
    });
    expect(response.body).not.toContain(appSecret);
    expect(response.body).not.toContain(transientToken);
    expect(writeAuditMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'whatsapp.connection.exchange' }),
    );
    expect(JSON.stringify(writeAuditMock.mock.calls)).not.toContain(appSecret);
    await app.close();
  });

  it('rejects malformed identifiers before calling Meta', async () => {
    vi.stubEnv('WHATSAPP_EMBEDDED_SIGNUP_ENABLED', 'true');
    vi.stubEnv('WHATSAPP_META_APP_ID', appId);
    vi.stubEnv('WHATSAPP_META_APP_SECRET', appSecret);
    vi.stubEnv('WHATSAPP_META_CONFIG_ID', configId);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const app = await routeApp();

    const response = await app.inject({
      method: 'POST',
      url: '/whatsapp/connection/exchange',
      payload: { code, waba_id: 'not-a-number', phone_number_id: phoneNumberId },
    });

    expect(response.statusCode).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
    await app.close();
  });
});

describe('Embedded Signup browser and security contract', () => {
  it('serves a narrow Facebook CSP allowlist and permits the login popup', async () => {
    const app = Fastify();
    await registerHelmet(app);
    app.get('/probe', async () => 'ok');
    const response = await app.inject({ method: 'GET', url: '/probe' });

    expect(response.headers['cross-origin-opener-policy']).toBe('same-origin-allow-popups');
    const csp = String(response.headers['content-security-policy']);
    expect(csp).toContain("script-src 'self' https://connect.facebook.net");
    expect(csp).toContain("frame-src 'self' https://www.facebook.com https://web.facebook.com");
    expect(csp).toContain("connect-src 'self' https://graph.facebook.com https://www.facebook.com");
    expect(csp).not.toContain('unsafe-eval');
    await app.close();
  });

  it('uses exact Facebook origins and supports v4 and v5 session info shapes', () => {
    const appJs = readFileSync(new URL('../public/admin/app.js', import.meta.url), 'utf8');
    expect(appJs).toContain("'https://www.facebook.com'");
    expect(appJs).toContain("'https://web.facebook.com'");
    expect(appJs).not.toMatch(/endsWith\(['"]facebook\.com/);
    expect(appJs).toContain("data.type !== 'WA_EMBEDDED_SIGNUP'");
    expect(appJs).toContain('payload.waba_id');
    expect(appJs).toContain('payload.messaging_account_ids');
    expect(appJs).toContain('payload.phone_number_id');
    expect(appJs).toContain("response_type: 'code'");
    expect(appJs).toContain('config_id: status.configId');
    expect(appJs).toContain("error?.code !== 'SCHEMA_NOT_READY'");
    expect(appJs).toContain('whatsAppSchemaPendingHtml');
  });
});

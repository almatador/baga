import type { MetaFetch } from '../providers/meta-cloud-api.js';

/**
 * Embedded Signup configuration and server-side code exchange.
 *
 * The browser only receives the App ID and Configuration ID. The App Secret
 * and the exchanged business token never leave this module.
 */

export type EmbeddedSignupReadiness = {
  enabled: boolean;
  ready: boolean;
  missing: string[];
  appId: string | null;
  configId: string | null;
  graphVersion: string;
  graphVersionConfigured: boolean;
  wabaConfigured: boolean;
  phoneNumberConfigured: boolean;
  webhookConfigured: boolean;
  metaEnabled: boolean;
  liveSendEnabled: boolean;
  subscribe: boolean;
};

export type EmbeddedSignupConfig = {
  appId: string;
  appSecret: string;
  configId: string;
  graphVersion: string;
  wabaId: string | null;
  phoneNumberId: string | null;
  subscribe: boolean;
};

export type EmbeddedSignupExchangeInput = {
  code: string;
  wabaId: string;
  phoneNumberId: string;
};

export type ConfiguredMatch = 'matched' | 'mismatch' | 'not_configured';

export type EmbeddedSignupExchangeResult = {
  verified: true;
  wabaId: string;
  phoneNumberId: string;
  configuredMatch: ConfiguredMatch;
  subscribed: boolean;
};

export class EmbeddedSignupError extends Error {
  constructor(
    message: string,
    readonly statusCode = 502,
    readonly code = 'META_EMBEDDED_SIGNUP_FAILED',
  ) {
    super(message);
    this.name = 'EmbeddedSignupError';
  }
}

const DEFAULT_GRAPH_VERSION = 'v27.0';

function firstValue(...values: Array<string | undefined>): string | null {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Readiness is derived from the environment only; no network call and no secret is returned. */
export function readEmbeddedSignupEnv(source: NodeJS.ProcessEnv = process.env): EmbeddedSignupReadiness {
  const appId = firstValue(source.WHATSAPP_META_APP_ID, source.META_APP_ID);
  const appSecret = firstValue(source.WHATSAPP_META_APP_SECRET, source.META_APP_SECRET);
  const configId = firstValue(source.WHATSAPP_META_CONFIG_ID, source.META_EMBEDDED_SIGNUP_CONFIG_ID);
  const graphVersion = firstValue(source.WHATSAPP_META_GRAPH_VERSION, source.META_GRAPH_VERSION);
  const verifyToken = firstValue(source.WHATSAPP_META_VERIFY_TOKEN, source.META_WEBHOOK_VERIFY_TOKEN);
  const wabaId = firstValue(source.WHATSAPP_META_WABA_ID);
  const phoneNumberId = firstValue(source.WHATSAPP_META_PHONE_NUMBER_ID);
  const enabled = source.WHATSAPP_EMBEDDED_SIGNUP_ENABLED === 'true';
  const missing = [
    !appId ? 'WHATSAPP_META_APP_ID' : null,
    !appSecret ? 'WHATSAPP_META_APP_SECRET' : null,
    !configId ? 'WHATSAPP_META_CONFIG_ID' : null,
  ].filter((value): value is string => Boolean(value));

  return {
    enabled,
    ready: enabled && missing.length === 0,
    missing,
    appId,
    configId,
    graphVersion: graphVersion ?? DEFAULT_GRAPH_VERSION,
    graphVersionConfigured: Boolean(graphVersion),
    wabaConfigured: Boolean(wabaId),
    phoneNumberConfigured: Boolean(phoneNumberId),
    webhookConfigured: Boolean(appSecret && verifyToken),
    metaEnabled: source.WHATSAPP_META_ENABLED === 'true',
    liveSendEnabled: source.WHATSAPP_LIVE_SEND_ENABLED === 'true',
    subscribe: source.WHATSAPP_EMBEDDED_SIGNUP_SUBSCRIBE === 'true',
  };
}

export function buildEmbeddedSignupConfig(source: NodeJS.ProcessEnv = process.env): EmbeddedSignupConfig | null {
  const readiness = readEmbeddedSignupEnv(source);
  if (!readiness.ready) return null;

  const appId = firstValue(source.WHATSAPP_META_APP_ID, source.META_APP_ID);
  const appSecret = firstValue(source.WHATSAPP_META_APP_SECRET, source.META_APP_SECRET);
  const configId = firstValue(source.WHATSAPP_META_CONFIG_ID, source.META_EMBEDDED_SIGNUP_CONFIG_ID);
  if (!appId || !appSecret || !configId) return null;

  return {
    appId,
    appSecret,
    configId,
    graphVersion: readiness.graphVersion,
    wabaId: firstValue(source.WHATSAPP_META_WABA_ID),
    phoneNumberId: firstValue(source.WHATSAPP_META_PHONE_NUMBER_ID),
    subscribe: readiness.subscribe,
  };
}

function metaError(message: string, code: string): EmbeddedSignupError {
  return new EmbeddedSignupError(message, 502, code);
}

async function readMetaJson(
  fetchImpl: MetaFetch,
  url: string,
  init: RequestInit,
  code: string,
  message: string,
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(10_000) });
  } catch {
    throw metaError('تعذر الاتصال بـ Meta. تحقق من الشبكة وحاول مرة أخرى.', `${code}_NETWORK`);
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok || !isRecord(body)) {
    throw metaError(message, code);
  }
  return body;
}

async function exchangeCode(
  config: EmbeddedSignupConfig,
  code: string,
  fetchImpl: MetaFetch,
): Promise<string> {
  const url = new URL(`https://graph.facebook.com/${config.graphVersion}/oauth/access_token`);
  url.searchParams.set('client_id', config.appId);
  url.searchParams.set('client_secret', config.appSecret);
  url.searchParams.set('code', code);

  const body = await readMetaJson(
    fetchImpl,
    url.toString(),
    { method: 'GET' },
    'META_CODE_EXCHANGE_FAILED',
    'تعذر التحقق من كود الربط مع Meta.',
  );
  const accessToken = typeof body.access_token === 'string' ? body.access_token.trim() : '';
  if (!accessToken) {
    throw metaError('لم تُرجع Meta رمز وصول صالحاً.', 'META_CODE_EXCHANGE_FAILED');
  }
  return accessToken;
}

async function verifyWaba(
  config: EmbeddedSignupConfig,
  accessToken: string,
  wabaId: string,
  fetchImpl: MetaFetch,
): Promise<void> {
  const url = new URL(`https://graph.facebook.com/${config.graphVersion}/${encodeURIComponent(wabaId)}`);
  url.searchParams.set('fields', 'id');

  const body = await readMetaJson(
    fetchImpl,
    url.toString(),
    { method: 'GET', headers: { authorization: `Bearer ${accessToken}` } },
    'META_WABA_VERIFICATION_FAILED',
    'تعذر التحقق من حساب واتساب.',
  );
  if (String(body.id ?? '') !== wabaId) {
    throw metaError('حساب واتساب لا يطابق المعرّف الذي أرسله المتصفح.', 'META_WABA_VERIFICATION_FAILED');
  }
}

async function verifyPhoneNumber(
  config: EmbeddedSignupConfig,
  accessToken: string,
  wabaId: string,
  phoneNumberId: string,
  fetchImpl: MetaFetch,
): Promise<void> {
  const url = new URL(
    `https://graph.facebook.com/${config.graphVersion}/${encodeURIComponent(wabaId)}/phone_numbers`,
  );
  url.searchParams.set('fields', 'id');
  url.searchParams.set('limit', '100');

  const body = await readMetaJson(
    fetchImpl,
    url.toString(),
    { method: 'GET', headers: { authorization: `Bearer ${accessToken}` } },
    'META_PHONE_VERIFICATION_FAILED',
    'تعذر التحقق من رقم واتساب.',
  );
  const rows = Array.isArray(body.data) ? body.data : [];
  const found = rows.some((row) => isRecord(row) && String(row.id ?? '') === phoneNumberId);
  if (!found) {
    throw metaError(
      'رقم واتساب لا ينتمي إلى حساب واتساب الذي تم التحقق منه.',
      'META_PHONE_VERIFICATION_FAILED',
    );
  }
}

async function subscribeApp(
  config: EmbeddedSignupConfig,
  accessToken: string,
  wabaId: string,
  fetchImpl: MetaFetch,
): Promise<void> {
  const url = new URL(
    `https://graph.facebook.com/${config.graphVersion}/${encodeURIComponent(wabaId)}/subscribed_apps`,
  );
  const body = await readMetaJson(
    fetchImpl,
    url.toString(),
    { method: 'POST', headers: { authorization: `Bearer ${accessToken}` } },
    'META_SUBSCRIPTION_FAILED',
    'تم التحقق من الحساب لكن تعذر اشتراك التطبيق في webhooks.',
  );
  if (body.success !== true) {
    throw metaError('لم تؤكد Meta نجاح اشتراك التطبيق في webhooks.', 'META_SUBSCRIPTION_FAILED');
  }
}

function compareConfigured(
  config: EmbeddedSignupConfig,
  input: EmbeddedSignupExchangeInput,
): ConfiguredMatch {
  const checks: boolean[] = [];
  if (config.wabaId) checks.push(config.wabaId === input.wabaId);
  if (config.phoneNumberId) checks.push(config.phoneNumberId === input.phoneNumberId);
  if (checks.length === 0) return 'not_configured';
  return checks.every(Boolean) ? 'matched' : 'mismatch';
}

/**
 * Exchanges a one-time Embedded Signup code and proves that the WABA and phone
 * number supplied by the browser belong to the token Meta returned.
 */
export async function exchangeEmbeddedSignupCode(
  config: EmbeddedSignupConfig,
  input: EmbeddedSignupExchangeInput,
  fetchImpl: MetaFetch = fetch,
): Promise<EmbeddedSignupExchangeResult> {
  const accessToken = await exchangeCode(config, input.code, fetchImpl);
  await verifyWaba(config, accessToken, input.wabaId, fetchImpl);
  await verifyPhoneNumber(config, accessToken, input.wabaId, input.phoneNumberId, fetchImpl);

  let subscribed = false;
  if (config.subscribe) {
    await subscribeApp(config, accessToken, input.wabaId, fetchImpl);
    subscribed = true;
  }

  return {
    verified: true,
    wabaId: input.wabaId,
    phoneNumberId: input.phoneNumberId,
    configuredMatch: compareConfigured(config, input),
    subscribed,
  };
}

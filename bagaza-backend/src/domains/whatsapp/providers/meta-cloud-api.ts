import { createHmac, timingSafeEqual } from 'node:crypto';

/** Provider contract used by outbound workflows. Implementations must not log message content or credentials. */
export interface WhatsAppProvider {
  sendText(to: string, body: string): Promise<{ providerMessageId: string }>;
  sendTemplate(input: {
    to: string;
    name: string;
    language: string;
    components?: Array<Record<string, unknown>>;
  }): Promise<{ providerMessageId: string }>;
}

export class WhatsAppProviderError extends Error {
  constructor(
    message: string,
    readonly outcome: 'rejected' | 'unknown',
    readonly errorCode: string,
    readonly retryable = false,
    readonly httpStatus?: number,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'WhatsAppProviderError';
  }
}

export function createMockWhatsAppProvider(
  record: (message: { kind: 'text' | 'template'; to: string; body?: string; templateName?: string }) => void = () => {},
): WhatsAppProvider {
  let sequence = 0;
  return {
    async sendText(to, body) {
      record({ kind: 'text', to: normalizeMetaPhone(to), body });
      return { providerMessageId: `mock-${++sequence}` };
    },
    async sendTemplate(input) {
      record({ kind: 'template', to: normalizeMetaPhone(input.to), templateName: input.name });
      return { providerMessageId: `mock-${++sequence}` };
    },
  };
}

export type MetaCloudConfig = {
  accessToken: string;
  phoneNumberId: string;
  graphVersion: string;
};

export type MetaFetch = typeof fetch;

function assertMetaConfig(config: MetaCloudConfig): void {
  if (!config.accessToken.trim() || !/^[0-9]+$/.test(config.phoneNumberId)) {
    throw new Error('Meta WhatsApp Cloud API configuration is invalid.');
  }
  if (!/^v\d+\.\d+$/.test(config.graphVersion)) {
    throw new Error('Set an explicitly supported Meta Graph API version (vNN.N).');
  }
}

/** Cloud API uses the recipient's international number without punctuation. Never infer a country code. */
export function normalizeMetaPhone(value: string): string {
  const digits = value.trim().replace(/^[+]/, '').replace(/[ ()-]/g, '');
  if (!/^\d{8,15}$/.test(digits) || digits.startsWith('0')) {
    throw new Error('WhatsApp recipient must be an international phone number.');
  }
  return `+${digits}`;
}

export function verifyMetaWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  appSecret: string,
): boolean {
  if (!signatureHeader || !appSecret || !/^sha256=[a-f0-9]{64}$/i.test(signatureHeader)) return false;
  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  const provided = Buffer.from(signatureHeader.slice('sha256='.length), 'hex');
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

export function verifyMetaWebhookChallenge(input: {
  mode?: string;
  token?: string;
  challenge?: string;
  expectedToken: string;
}): string | null {
  if (
    input.mode !== 'subscribe'
    || !input.token
    || !input.challenge
    || !input.expectedToken
    || !constantTimeStringEqual(input.token, input.expectedToken)
  ) return null;
  return input.challenge;
}

function constantTimeStringEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

export type NormalizedMetaWebhookEvent =
  | {
      kind: 'message';
      eventKey: string;
      phone: string;
      providerMessageId: string;
      timestamp: number;
      text: string;
      messageType: 'text' | 'image' | 'media_group' | 'system';
      contextMessageId?: string;
    }
  | {
      kind: 'status';
      eventKey: string;
      providerMessageId: string;
      recipient: string;
      timestamp: number;
      status: 'sent' | 'delivered' | 'read' | 'failed';
      errorCodes: string[];
    };

export type MetaWebhookIdentity = {
  wabaId?: string;
  phoneNumberId?: string;
};

export type IgnoredMetaWebhookItem = {
  reason:
    | 'invalid_entry'
    | 'unsupported_field'
    | 'invalid_change'
    | 'invalid_change_value'
    | 'missing_waba_id'
    | 'waba_id_mismatch'
    | 'missing_phone_number_id'
    | 'phone_number_id_mismatch'
    | 'invalid_message'
    | 'message_parse_failed'
    | 'invalid_status'
    | 'status_parse_failed';
  entryIndex: number;
  changeIndex?: number;
  itemIndex?: number;
  itemKind: 'entry' | 'change' | 'message' | 'status';
};

export type NormalizedMetaWebhookResult = {
  events: NormalizedMetaWebhookEvent[];
  ignored: IgnoredMetaWebhookItem[];
};

function compactIdentity(identity: MetaWebhookIdentity) {
  return {
    wabaId: identity.wabaId?.trim() || undefined,
    phoneNumberId: identity.phoneNumberId?.trim() || undefined,
  };
}

/** Parse only the WhatsApp fields required to process messages and delivery receipts; discard the raw payload. */
export function normalizeMetaWebhookDetailed(
  payload: unknown,
  identity: MetaWebhookIdentity = {},
): NormalizedMetaWebhookResult {
  if (!isRecord(payload) || payload.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) {
    throw new Error('Unsupported Meta webhook payload.');
  }
  const expected = compactIdentity(identity);
  const events: NormalizedMetaWebhookEvent[] = [];
  const ignored: IgnoredMetaWebhookItem[] = [];

  payload.entry.forEach((entry, entryIndex) => {
    try {
      if (!isRecord(entry) || !Array.isArray(entry.changes)) {
        ignored.push({ reason: 'invalid_entry', entryIndex, itemKind: 'entry' });
        return;
      }
      if (expected.wabaId) {
        if (typeof entry.id !== 'string' || !entry.id) {
          ignored.push({ reason: 'missing_waba_id', entryIndex, itemKind: 'entry' });
          return;
        }
        if (entry.id !== expected.wabaId) {
          ignored.push({ reason: 'waba_id_mismatch', entryIndex, itemKind: 'entry' });
          return;
        }
      }

      entry.changes.forEach((change, changeIndex) => {
        try {
          if (!isRecord(change)) {
            ignored.push({ reason: 'invalid_change', entryIndex, changeIndex, itemKind: 'change' });
            return;
          }
          if (change.field !== 'messages') {
            ignored.push({ reason: 'unsupported_field', entryIndex, changeIndex, itemKind: 'change' });
            return;
          }
          if (!isRecord(change.value)) {
            ignored.push({ reason: 'invalid_change_value', entryIndex, changeIndex, itemKind: 'change' });
            return;
          }
          const value = change.value;

          if (expected.phoneNumberId) {
            const metadata = isRecord(value.metadata) ? value.metadata : null;
            const phoneNumberId = metadata && typeof metadata.phone_number_id === 'string'
              ? metadata.phone_number_id
              : null;
            if (!phoneNumberId) {
              ignored.push({ reason: 'missing_phone_number_id', entryIndex, changeIndex, itemKind: 'change' });
              return;
            }
            if (phoneNumberId !== expected.phoneNumberId) {
              ignored.push({ reason: 'phone_number_id_mismatch', entryIndex, changeIndex, itemKind: 'change' });
              return;
            }
          }

          if (Array.isArray(value.messages)) {
            value.messages.forEach((message, itemIndex) => {
              try {
                if (!isRecord(message) || typeof message.id !== 'string' || typeof message.from !== 'string') {
                  ignored.push({
                    reason: 'invalid_message',
                    entryIndex,
                    changeIndex,
                    itemIndex,
                    itemKind: 'message',
                  });
                  return;
                }
                const type = message.type;
                const text = type === 'text' && isRecord(message.text) && typeof message.text.body === 'string'
                  ? message.text.body
                  : type === 'image' ? '[صورة مرفقة — لا يتم تنزيل الوسائط تلقائيًا]'
                    : `[رسالة غير نصية: ${typeof type === 'string' ? type.slice(0, 20) : 'unknown'}]`;
                const messageType = type === 'text' ? 'text' : type === 'image' ? 'image' : 'system';
                const timestamp = parseTimestamp(message.timestamp);
                const phone = normalizeMetaPhone(message.from);
                events.push({
                  kind: 'message',
                  eventKey: `message:${message.id}`,
                  phone,
                  providerMessageId: message.id,
                  timestamp,
                  text: text.slice(0, 4000),
                  messageType,
                  ...(isRecord(message.context) && typeof message.context.id === 'string'
                    ? { contextMessageId: message.context.id }
                    : {}),
                });
              } catch {
                ignored.push({
                  reason: 'message_parse_failed',
                  entryIndex,
                  changeIndex,
                  itemIndex,
                  itemKind: 'message',
                });
              }
            });
          }

          if (Array.isArray(value.statuses)) {
            value.statuses.forEach((status, itemIndex) => {
              try {
                if (
                  !isRecord(status)
                  || typeof status.id !== 'string'
                  || typeof status.recipient_id !== 'string'
                  || !isMetaStatus(status.status)
                ) {
                  ignored.push({
                    reason: 'invalid_status',
                    entryIndex,
                    changeIndex,
                    itemIndex,
                    itemKind: 'status',
                  });
                  return;
                }
                const timestamp = parseTimestamp(status.timestamp);
                const errorCodes = Array.isArray(status.errors)
                  ? status.errors.flatMap((error) => isRecord(error) && (typeof error.code === 'number' || typeof error.code === 'string')
                    ? [String(error.code).slice(0, 40)]
                    : [])
                  : [];
                events.push({
                  kind: 'status',
                  eventKey: `status:${status.id}:${status.status}:${timestamp}:${status.recipient_id}`,
                  providerMessageId: status.id,
                  recipient: normalizeMetaPhone(status.recipient_id),
                  timestamp,
                  status: status.status,
                  errorCodes,
                });
              } catch {
                ignored.push({
                  reason: 'status_parse_failed',
                  entryIndex,
                  changeIndex,
                  itemIndex,
                  itemKind: 'status',
                });
              }
            });
          }
        } catch {
          ignored.push({ reason: 'invalid_change', entryIndex, changeIndex, itemKind: 'change' });
        }
      });
    } catch {
      ignored.push({ reason: 'invalid_entry', entryIndex, itemKind: 'entry' });
    }
  });

  return { events, ignored };
}

export function normalizeMetaWebhook(
  payload: unknown,
  identity: MetaWebhookIdentity = {},
): NormalizedMetaWebhookEvent[] {
  return normalizeMetaWebhookDetailed(payload, identity).events;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isMetaStatus(value: unknown): value is 'sent' | 'delivered' | 'read' | 'failed' {
  return value === 'sent' || value === 'delivered' || value === 'read' || value === 'failed';
}

function parseTimestamp(value: unknown): number {
  if (typeof value !== 'string' || !/^\d{1,12}$/.test(value)) throw new Error('Invalid Meta webhook timestamp.');
  const timestamp = Number(value);
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0 || timestamp > 253_402_300_799) {
    throw new Error('Invalid Meta webhook timestamp.');
  }
  return timestamp;
}

export function createMetaCloudApiProvider(config: MetaCloudConfig, fetchImpl: MetaFetch = fetch): WhatsAppProvider {
  assertMetaConfig(config);
  const endpoint = `https://graph.facebook.com/${config.graphVersion}/${config.phoneNumberId}/messages`;

  async function send(payload: Record<string, unknown>): Promise<{ providerMessageId: string }> {
    let response: Response;
    try {
      response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${config.accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ messaging_product: 'whatsapp', ...payload }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new WhatsAppProviderError(
        'Meta WhatsApp request outcome is unknown.',
        'unknown',
        'network_outcome_unknown',
      );
    }

    let responseBody: unknown;
    try {
      responseBody = await response.json();
    } catch {
      if (response.ok) {
        throw new WhatsAppProviderError(
          'Meta WhatsApp response outcome is unknown.',
          'unknown',
          'invalid_success_response',
          false,
          response.status,
        );
      }
    }
    if (!response.ok || !isRecord(responseBody) || !Array.isArray(responseBody.messages)) {
      const errorCode = isRecord(responseBody) && isRecord(responseBody.error)
        ? String(responseBody.error.code ?? 'provider_error').slice(0, 40)
        : 'provider_error';
      if (response.status >= 500) {
        throw new WhatsAppProviderError(
          'Meta WhatsApp response outcome is unknown.',
          'unknown',
          errorCode,
          false,
          response.status,
        );
      }
      const retryHeader = response.headers.get('retry-after');
      const retryAfterSeconds = retryHeader && /^\d+$/.test(retryHeader)
        ? Math.min(Number(retryHeader), 3600)
        : undefined;
      throw new WhatsAppProviderError(
        `Meta WhatsApp request rejected (${response.status}; ${errorCode}).`,
        'rejected',
        errorCode,
        response.status === 429,
        response.status,
        retryAfterSeconds,
      );
    }
    const first = responseBody.messages[0];
    if (!isRecord(first) || typeof first.id !== 'string' || !first.id) {
      throw new WhatsAppProviderError(
        'Meta WhatsApp response outcome is unknown.',
        'unknown',
        'missing_provider_message_id',
        false,
        response.status,
      );
    }
    return { providerMessageId: first.id };
  }

  return {
    sendText(to, body) {
      if (!body.trim() || body.length > 4096) throw new Error('WhatsApp text message is empty or too long.');
      return send({ to: normalizeMetaPhone(to).slice(1), type: 'text', text: { preview_url: false, body } });
    },
    sendTemplate(input) {
      if (!/^[a-z0-9_]{1,512}$/.test(input.name) || !/^[a-z]{2,3}_[A-Z]{2,4}$/.test(input.language)) {
        throw new Error('WhatsApp template name or language is invalid.');
      }
      return send({
        to: normalizeMetaPhone(input.to).slice(1),
        type: 'template',
        template: {
          name: input.name,
          language: { code: input.language },
          ...(input.components ? { components: input.components } : {}),
        },
      });
    },
  };
}

/** Meta is opt-in only. Incomplete credentials never trigger network traffic or a fallback provider. */
export function metaCloudProviderFromEnv(
  env: NodeJS.ProcessEnv,
  fetchImpl: MetaFetch = fetch,
): WhatsAppProvider | null {
  if (env.WHATSAPP_PROVIDER !== 'meta-cloud-api' || env.WHATSAPP_META_ENABLED !== 'true') return null;
  const accessToken = env.WHATSAPP_META_ACCESS_TOKEN;
  const phoneNumberId = env.WHATSAPP_META_PHONE_NUMBER_ID;
  const graphVersion = env.WHATSAPP_META_GRAPH_VERSION;
  if (!accessToken || !phoneNumberId || !graphVersion) {
    throw new Error('Meta WhatsApp is explicitly enabled but required configuration is incomplete.');
  }
  return createMetaCloudApiProvider({ accessToken, phoneNumberId, graphVersion }, fetchImpl);
}

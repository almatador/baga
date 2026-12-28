/**
 * Pure, offline WhatsApp Control Center policy helpers.
 *
 * No database, network, or secret-value access happens here. Every function
 * is deterministic so it can be unit tested without Meta or MySQL.
 */

import { validateMediaDescriptor, type WhatsAppMediaMimeType } from './media-policy.js';

export const SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

export const THREAD_FILTERS = [
  'all',
  'unread',
  'linked',
  'unlinked',
  'open',
  'closed',
] as const;
export type ThreadFilter = (typeof THREAD_FILTERS)[number];

export const TEMPLATE_STATUSES = ['Approved', 'Pending', 'Rejected'] as const;
export type TemplateStatus = (typeof TEMPLATE_STATUSES)[number];

export const ORDER_STATUS_TEMPLATE_KEYS = [
  'order_confirmation',
  'shipped',
  'out_for_delivery',
  'delivered',
  'cancelled',
  'postponed',
] as const;
export type OrderStatusTemplateKey = (typeof ORDER_STATUS_TEMPLATE_KEYS)[number];

export const KEYWORD_MATCH_TYPES = ['contains', 'exact', 'starts_with'] as const;
export const KEYWORD_REPLY_TYPES = ['text', 'template'] as const;

export const CONTROL_CENTER_ENV_KEYS = [
  'WHATSAPP_META_APP_SECRET',
  'WHATSAPP_META_VERIFY_TOKEN',
  'WHATSAPP_META_ACCESS_TOKEN',
  'WHATSAPP_META_WABA_ID',
  'WHATSAPP_META_PHONE_NUMBER_ID',
  'WHATSAPP_LIVE_SEND_ENABLED',
] as const;
export type ControlCenterEnvKey = (typeof CONTROL_CENTER_ENV_KEYS)[number];

const ENV_ALIASES: Record<ControlCenterEnvKey, readonly string[]> = {
  WHATSAPP_META_APP_SECRET: ['WHATSAPP_META_APP_SECRET', 'META_APP_SECRET'],
  WHATSAPP_META_VERIFY_TOKEN: ['WHATSAPP_META_VERIFY_TOKEN', 'META_WEBHOOK_VERIFY_TOKEN'],
  WHATSAPP_META_ACCESS_TOKEN: ['WHATSAPP_META_ACCESS_TOKEN'],
  WHATSAPP_META_WABA_ID: ['WHATSAPP_META_WABA_ID'],
  WHATSAPP_META_PHONE_NUMBER_ID: ['WHATSAPP_META_PHONE_NUMBER_ID'],
  WHATSAPP_LIVE_SEND_ENABLED: ['WHATSAPP_LIVE_SEND_ENABLED'],
};

export type BusinessHourDay = {
  day: number;
  enabled: boolean;
  open: string;
  close: string;
};

export type ServiceWindowStatus = {
  state: 'open' | 'expired' | 'no_inbound';
  within: boolean;
  template_required: boolean;
  expires_at: string | null;
  remaining_seconds: number;
};

function toDate(value: Date | string | null | undefined): Date | null {
  if (value == null) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

/** 24-hour customer service window countdown for a conversation. */
export function serviceWindowStatus(
  lastInboundAt: Date | string | null | undefined,
  now: Date = new Date(),
): ServiceWindowStatus {
  const inbound = toDate(lastInboundAt);
  if (!inbound) {
    return {
      state: 'no_inbound',
      within: false,
      template_required: true,
      expires_at: null,
      remaining_seconds: 0,
    };
  }
  const expiresAt = inbound.getTime() + SERVICE_WINDOW_MS;
  const remaining = expiresAt - now.getTime();
  if (remaining <= 0) {
    return {
      state: 'expired',
      within: false,
      template_required: true,
      expires_at: new Date(expiresAt).toISOString(),
      remaining_seconds: 0,
    };
  }
  return {
    state: 'open',
    within: true,
    template_required: false,
    expires_at: new Date(expiresAt).toISOString(),
    remaining_seconds: Math.floor(remaining / 1000),
  };
}

/** Prisma `where` fragment for the inbox filter chips. `status` stays additive. */
export function threadFilterWhere(filter: ThreadFilter | string | undefined) {
  switch (filter) {
    case 'unread':
      return { unread_count: { gt: 0 } };
    case 'linked':
      return { customer_id: { not: null } };
    case 'unlinked':
      return { customer_id: null };
    case 'open':
      return { status: 'open' };
    case 'closed':
      return { status: 'closed' };
    default:
      return {};
  }
}

/** Normalizes Meta / local / env template statuses to three UI buckets. */
export function normalizeTemplateStatus(raw: unknown): TemplateStatus {
  const value = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (value === 'APPROVED' || value === 'APPROVED_LOCAL') return 'Approved';
  if (['REJECTED', 'DISABLED', 'PAUSED', 'DELETED'].includes(value)) return 'Rejected';
  return 'Pending';
}

/** Maps a BAGAZA order lifecycle status to a configurable template slot. */
export function orderStatusMappingKey(status: string | null | undefined): OrderStatusTemplateKey | null {
  switch ((status ?? '').trim().toLowerCase()) {
    case 'confirmed':
      return 'order_confirmation';
    case 'preparing':
    case 'ready':
    case 'shipped':
      return 'shipped';
    case 'out_for_delivery':
      return 'out_for_delivery';
    case 'delivered':
      return 'delivered';
    case 'cancelled':
      return 'cancelled';
    case 'postponed':
      return 'postponed';
    default:
      return null;
  }
}

/** True only when the name/language pair is in the worker env allowlist. */
export function isTemplateSendReady(
  name: string,
  language: string,
  allowedTemplates: ReadonlyArray<{ name: string; language: string }>,
): boolean {
  return allowedTemplates.some((item) => item.name === name && item.language === language);
}

export function buildTemplateCatalog(input: {
  envTemplates: ReadonlyArray<{ name: string; language: string }>;
  dbTemplates: ReadonlyArray<{
    id: number;
    name: string;
    language: string;
    status: string;
    category: string | null;
    source: string;
    last_synced_at: Date | string | null;
  }>;
}) {
  const envKeys = new Set(input.envTemplates.map((item) => `${item.name}:${item.language}`));
  const seen = new Set<string>();
  const items: Array<{
    id: number | null;
    name: string;
    language: string;
    status: TemplateStatus;
    category: string | null;
    source: string;
    last_synced_at: string | null;
    in_env_allowlist: boolean;
    send_ready: boolean;
  }> = [];

  for (const template of input.dbTemplates) {
    const key = `${template.name}:${template.language}`;
    const status = normalizeTemplateStatus(template.status);
    const inEnv = envKeys.has(key);
    seen.add(key);
    items.push({
      id: template.id,
      name: template.name,
      language: template.language,
      status,
      category: template.category ?? null,
      source: template.source,
      last_synced_at: template.last_synced_at ? new Date(template.last_synced_at).toISOString() : null,
      in_env_allowlist: inEnv,
      send_ready: status === 'Approved' && inEnv,
    });
  }

  for (const template of input.envTemplates) {
    const key = `${template.name}:${template.language}`;
    if (seen.has(key)) continue;
    items.push({
      id: null,
      name: template.name,
      language: template.language,
      status: 'Approved',
      category: null,
      source: 'env',
      last_synced_at: null,
      in_env_allowlist: true,
      send_ready: true,
    });
  }

  return items.sort((left, right) =>
    left.name.localeCompare(right.name) || left.language.localeCompare(right.language),
  );
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidTimeHHMM(value: unknown): value is string {
  return typeof value === 'string' && TIME_RE.test(value);
}

export function isValidTimezone(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim() || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

/** Default business hours: every day 10:00–22:00 (day 0 = Sunday). */
export function defaultBusinessHours(): BusinessHourDay[] {
  return Array.from({ length: 7 }, (_, day) => ({
    day,
    enabled: true,
    open: '10:00',
    close: '22:00',
  }));
}

export function normalizeBusinessHours(value: unknown): BusinessHourDay[] {
  if (!Array.isArray(value)) return defaultBusinessHours();
  const byDay = new Map<number, BusinessHourDay>();
  for (const raw of value) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const entry = raw as Record<string, unknown>;
    const day = Number(entry.day);
    if (!Number.isInteger(day) || day < 0 || day > 6) continue;
    if (!isValidTimeHHMM(entry.open) || !isValidTimeHHMM(entry.close)) continue;
    byDay.set(day, {
      day,
      enabled: Boolean(entry.enabled),
      open: entry.open,
      close: entry.close,
    });
  }
  if (!byDay.size) return defaultBusinessHours();
  return Array.from({ length: 7 }, (_, day) =>
    byDay.get(day) ?? { day, enabled: false, open: '10:00', close: '22:00' },
  );
}

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

/** Evaluates business hours in the configured timezone. Pure/offline. */
export function evaluateBusinessHours(
  now: Date,
  hours: ReadonlyArray<BusinessHourDay>,
  timezone = 'Africa/Cairo',
): { within: boolean; local_day: number; local_time: string } {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);
  } catch {
    return { within: false, local_day: -1, local_time: '00:00' };
  }
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  const localDay = WEEKDAY_INDEX[read('weekday')] ?? -1;
  const hour = Number(read('hour'));
  const minute = Number(read('minute'));
  const localTime = `${String(Number.isFinite(hour) ? hour : 0).padStart(2, '0')}:${String(
    Number.isFinite(minute) ? minute : 0,
  ).padStart(2, '0')}`;
  const slot = hours.find((item) => item.day === localDay);
  if (!slot || !slot.enabled) return { within: false, local_day: localDay, local_time: localTime };

  const minutes = (time: string) => {
    const [h, m] = time.split(':').map(Number);
    return (h ?? 0) * 60 + (m ?? 0);
  };
  const nowMinutes = (Number.isFinite(hour) ? hour : 0) * 60 + (Number.isFinite(minute) ? minute : 0);
  const open = minutes(slot.open);
  const close = minutes(slot.close);
  if (close <= open) return { within: false, local_day: localDay, local_time: localTime };
  return { within: nowMinutes >= open && nowMinutes < close, local_day: localDay, local_time: localTime };
}

/** Arabic/Latin text normalization shared with keyword matching. */
export function normalizeKeywordText(input: string): string {
  return String(input)
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/[ـ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export type KeywordTriggerLike = {
  id: number;
  keyword: string;
  match_type: string;
  reply_type: string;
  reply_text: string | null;
  template_name: string | null;
  template_language: string | null;
  is_active: boolean;
  priority: number;
};

export function keywordMatches(
  normalizedText: string,
  keyword: string,
  matchType: string,
): boolean {
  const needle = normalizeKeywordText(keyword);
  if (!needle) return false;
  if (matchType === 'exact') return normalizedText === needle;
  if (matchType === 'starts_with') return normalizedText.startsWith(needle);
  return normalizedText.includes(needle);
}

/** Highest priority active trigger; ties resolved by lowest id. */
export function findMatchingKeywordTrigger<T extends KeywordTriggerLike>(
  text: string,
  triggers: ReadonlyArray<T>,
): T | null {
  const normalized = normalizeKeywordText(text);
  if (!normalized) return null;
  const matches = triggers
    .filter((trigger) => trigger.is_active && keywordMatches(normalized, trigger.keyword, trigger.match_type))
    .sort((left, right) => right.priority - left.priority || left.id - right.id);
  for (const trigger of matches) {
    if (trigger.reply_type === 'template') {
      if (trigger.template_name && trigger.template_language) return trigger;
      continue;
    }
    if (trigger.reply_text?.trim()) return trigger;
  }
  return null;
}

/** Safe six-variable checklist — returns status only, never an env value. */
export function envPresence(
  source: NodeJS.ProcessEnv = process.env,
): Array<{ key: ControlCenterEnvKey; status: 'configured' | 'missing' }> {
  return CONTROL_CENTER_ENV_KEYS.map((key) => {
    const configured = ENV_ALIASES[key].some((name) => Boolean(source[name]?.trim()));
    return { key, status: configured ? 'configured' : 'missing' };
  });
}

export function liveSendEnabled(source: NodeJS.ProcessEnv = process.env): boolean {
  return source.WHATSAPP_LIVE_SEND_ENABLED?.trim().toLowerCase() === 'true';
}

export type MediaPrecheck =
  | { ok: true; mime_type: WhatsAppMediaMimeType; extension: string; size_bytes: number }
  | { ok: false; code: string };

/** Wraps the shared media-policy allowlist/size check for attachment precheck. */
export function precheckMedia(input: { mimeType: unknown; sizeBytes: unknown }): MediaPrecheck {
  const result = validateMediaDescriptor({ mimeType: input.mimeType, sizeBytes: input.sizeBytes });
  if (!result.ok) return { ok: false, code: result.code };
  return {
    ok: true,
    mime_type: result.mimeType,
    extension: result.extension,
    size_bytes: result.sizeBytes,
  };
}

export const WORKER_STALE_AFTER_MS = 90_000;
export type WorkerHealthStatus = 'alive' | 'stale' | 'not_tracked';

export function workerHealthStatus(
  lastSeenAt: Date | string | null | undefined,
  now: Date = new Date(),
  staleAfterMs = WORKER_STALE_AFTER_MS,
): WorkerHealthStatus {
  const lastSeen = toDate(lastSeenAt);
  if (!lastSeen) return 'not_tracked';
  return now.getTime() - lastSeen.getTime() <= staleAfterMs ? 'alive' : 'stale';
}

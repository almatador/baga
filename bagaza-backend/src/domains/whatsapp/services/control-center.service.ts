import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from '../../../core/database/index.js';
import {
  defaultBusinessHours,
  evaluateBusinessHours,
  findMatchingKeywordTrigger,
  normalizeBusinessHours,
  type BusinessHourDay,
} from './control-center.policy.js';

export type AutomationSettingsView = {
  welcome_enabled: boolean;
  welcome_message: string | null;
  out_of_hours_enabled: boolean;
  out_of_hours_message: string | null;
  business_hours: BusinessHourDay[];
  timezone: string;
  order_status_notifications_enabled: boolean;
};

export function defaultAutomationSettings(): AutomationSettingsView {
  return {
    welcome_enabled: false,
    welcome_message: null,
    out_of_hours_enabled: false,
    out_of_hours_message: null,
    business_hours: defaultBusinessHours(),
    timezone: 'Africa/Cairo',
    order_status_notifications_enabled: true,
  };
}

export function automationSettingsView(row: {
  welcome_enabled: boolean;
  welcome_message: string | null;
  out_of_hours_enabled: boolean;
  out_of_hours_message: string | null;
  business_hours: Prisma.JsonValue | null;
  timezone: string;
  order_status_notifications_enabled: boolean;
} | null): AutomationSettingsView {
  if (!row) return defaultAutomationSettings();
  return {
    welcome_enabled: Boolean(row.welcome_enabled),
    welcome_message: row.welcome_message,
    out_of_hours_enabled: Boolean(row.out_of_hours_enabled),
    out_of_hours_message: row.out_of_hours_message,
    business_hours: normalizeBusinessHours(row.business_hours),
    timezone: row.timezone || 'Africa/Cairo',
    order_status_notifications_enabled: row.order_status_notifications_enabled !== false,
  };
}

export type AutomationDecision =
  | { type: 'text'; text: string; source: 'keyword' | 'out_of_hours' | 'welcome'; trigger_id?: number }
  | { type: 'template'; name: string; language: string; source: 'keyword'; trigger_id?: number };

/**
 * Best-effort inbound automation resolution. Missing 006 tables or any
 * storage failure return null so the legacy intent bot keeps working.
 */
export async function resolveAutomationDecision(input: {
  text: string;
  isGreeting: boolean;
  now?: Date;
  db?: PrismaClient | Prisma.TransactionClient;
}): Promise<AutomationDecision | null> {
  const db = input.db ?? prisma;
  try {
    const row = await db.whatsapp_automation_settings.findFirst({ orderBy: { id: 'asc' } });
    const settings = automationSettingsView(row);

    const triggers = await db.whatsapp_keyword_triggers.findMany({
      where: { is_active: true },
      orderBy: [{ priority: 'desc' }, { id: 'asc' }],
      take: 100,
      select: {
        id: true,
        keyword: true,
        match_type: true,
        reply_type: true,
        reply_text: true,
        template_name: true,
        template_language: true,
        is_active: true,
        priority: true,
      },
    });
    const matched = findMatchingKeywordTrigger(input.text, triggers);
    if (matched) {
      if (
        matched.reply_type === 'template'
        && matched.template_name
        && matched.template_language
      ) {
        return {
          type: 'template',
          name: matched.template_name,
          language: matched.template_language,
          source: 'keyword',
          trigger_id: matched.id,
        };
      }
      if (matched.reply_text?.trim()) {
        return {
          type: 'text',
          text: matched.reply_text.trim(),
          source: 'keyword',
          trigger_id: matched.id,
        };
      }
    }

    const now = input.now ?? new Date();
    if (
      settings.out_of_hours_enabled
      && settings.out_of_hours_message?.trim()
      && !evaluateBusinessHours(now, settings.business_hours, settings.timezone).within
    ) {
      return {
        type: 'text',
        text: settings.out_of_hours_message.trim(),
        source: 'out_of_hours',
      };
    }

    if (input.isGreeting && settings.welcome_enabled && settings.welcome_message?.trim()) {
      return { type: 'text', text: settings.welcome_message.trim(), source: 'welcome' };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Queues a template auto-reply in the outbound outbox. The worker still
 * enforces live-send gating and the env template allowlist.
 */
export async function queueAutomationTemplate(input: {
  phone: string;
  chatJid: string;
  name: string;
  language: string;
}): Promise<boolean> {
  try {
    const thread = await prisma.whatsapp_threads.findFirst({
      where: { OR: [{ phone: input.phone }, { chat_jid: input.chatJid }] },
      select: { id: true, customer_id: true, phone: true },
    });
    if (!thread?.phone) return false;
    await prisma.whatsapp_messages.create({
      data: {
        thread_id: thread.id,
        customer_id: thread.customer_id,
        phone: thread.phone,
        message: `قالب WhatsApp: ${input.name}`,
        message_type: 'template',
        sender: 'bot',
        direction: 'outbound',
        status: 'queued',
        idempotency_key: `auto-tpl:${thread.phone}:${randomUUID()}`, // 13 + 9 + 36 = 58 chars
        metadata: {
          kind: 'keyword_trigger',
          template: { name: input.name, language: input.language, components: [] },
        },
      },
    });
    return true;
  } catch {
    return false;
  }
}

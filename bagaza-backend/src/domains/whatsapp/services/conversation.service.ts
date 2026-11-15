import { Prisma } from '@prisma/client';
import { prisma } from '../../../core/database/index.js';
import { normalizeText } from '../../orders/services/intake.parser.js';

/**
 * Multi-turn WhatsApp conversation state.
 *
 * Keyed by the customer's phone (not by chat), so a customer can start in a
 * group and finish in a DM. State expires quickly: a stale draft must never
 * turn a "بكام؟" message into an order.
 */

export const CONVERSATION_TTL_MINUTES = 30;

export type ConversationStage = 'awaiting_variant' | 'awaiting_address';

export type ConversationDraft = {
  text: string;
  productId: number;
  variantId: number;
  quantity: number;
  code: string;
  productName: string;
  color: string;
  size: string;
  source: 'dm' | 'group';
  groupId: number | null;
};

export type Conversation = {
  phone: string;
  chatJid: string;
  stage: ConversationStage;
  draft: ConversationDraft;
};

const CANCEL_WORDS = [
  'الغاء',
  'الغي',
  'إلغاء',
  'إلغى',
  'cancel',
  'ابدا من جديد',
  'ابدأ من جديد',
  'من الاول',
  'مسح',
];

export function isCancelMessage(text: string): boolean {
  const normalized = normalizeText(text);
  return CANCEL_WORDS.some((word) => normalized === normalizeText(word));
}

/** Strips polite prefixes so we store "شارع ..." instead of "العنوان: شارع ...". */
export function extractAddress(text: string): string | null {
  const cleaned = text
    .replace(/^\s*(?:العنوان|عنوان(?:ي)?|address)\s*[:\-–]?\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length < 8) return null;
  if (cleaned.length > 500) return cleaned.slice(0, 500);

  // Require a number + some letters; "أسود" or "بكام" must not become an address.
  const hasDigit = /\d/.test(cleaned);
  const letters = cleaned.replace(/[^\p{L}]/gu, '');
  if (!hasDigit && letters.length < 12) return null;

  return cleaned;
}

/** Explicitly looks like an address (used before asking, never to guess). */
export function looksLikeAddress(text: string): boolean {
  const normalized = normalizeText(text);
  if (/(?:عنوان|شارع|عماره|عقار|شقه|دور|مدينه|حي|منطقه|بجوار|امام)/.test(normalized)) {
    return extractAddress(text) !== null;
  }
  return false;
}

export function addressPrompt(): string {
  return [
    'تمام 👌 محتاجين عنوان التوصيل بالتفصيل:',
    'المحافظة - المدينة - الشارع - رقم العمارة - الدور/الشقة',
    'ولو تحب تكتب رقم موبايل بديل.',
  ].join('\n');
}

export async function getConversation(phone: string): Promise<Conversation | null> {
  const row = await prisma.whatsapp_conversations.findUnique({ where: { phone } });
  if (!row) return null;

  if (!row.expires_at || row.expires_at.getTime() <= Date.now()) {
    await clearConversation(phone);
    return null;
  }

  if (!row.draft_json) return null;

  return {
    phone: row.phone,
    chatJid: row.chat_jid,
    stage: row.stage as ConversationStage,
    draft: row.draft_json as unknown as ConversationDraft,
  };
}

export async function saveConversation(
  phone: string,
  chatJid: string,
  stage: ConversationStage,
  draft: ConversationDraft,
): Promise<void> {
  const expiresAt = new Date(Date.now() + CONVERSATION_TTL_MINUTES * 60_000);

  await prisma.whatsapp_conversations.upsert({
    where: { phone },
    update: {
      chat_jid: chatJid,
      stage,
      draft_json: draft as unknown as Prisma.InputJsonValue,
      expires_at: expiresAt,
    },
    create: {
      phone,
      chat_jid: chatJid,
      stage,
      draft_json: draft as unknown as Prisma.InputJsonValue,
      expires_at: expiresAt,
    },
  });
}

export async function clearConversation(phone: string): Promise<void> {
  await prisma.whatsapp_conversations.deleteMany({ where: { phone } });
}

/**
 * WhatsApp worker.
 *
 * Transport: Baileys (WhatsApp Web multi-device) on the dedicated bot number.
 * The worker owns the socket; all business logic lives in
 * src/domains/whatsapp/services/inbound.service.ts.
 *
 * Setup:
 *   1. npm i @whiskeysockets/baileys
 *   2. WHATSAPP_SESSION_LABEL=main  (matches a row in whatsapp_sessions)
 *   3. npx tsx scripts/whatsapp-worker.ts
 *   4. Scan the QR code with the bot phone (once; credentials are stored on disk)
 */
import 'dotenv/config';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import pino from 'pino';
import { prisma } from '../src/core/database/index.js';
import { handleInbound } from '../src/domains/whatsapp/services/inbound.service.js';
import { drainOutbox } from '../src/domains/whatsapp/services/outbox.service.js';
import {
  drainQueue,
  type DistributionSender,
} from '../src/domains/marketing/services/distribution.service.js';

const LABEL = process.env.WHATSAPP_SESSION_LABEL ?? 'main';
const SESSION_DIR = resolve(process.env.WHATSAPP_SESSION_DIR ?? `.wa-session-${LABEL}`);
const TRANSPORT = (process.env.WHATSAPP_TRANSPORT ?? 'baileys').toLowerCase();
const PACKAGE = '@whiskeysockets/baileys';

async function setSession(status: 'connecting' | 'connected' | 'disconnected' | 'error', error?: string) {
  await prisma.whatsapp_sessions.upsert({
    where: { label: LABEL },
    update: {
      status,
      last_connected_at: status === 'connected' ? new Date() : undefined,
      last_error: error?.slice(0, 1000) ?? null,
    },
    create: { label: LABEL, status, last_error: error?.slice(0, 1000) ?? null },
  });
}

async function main() {
  if (TRANSPORT === 'mock') {
    await setSession('connected');
    console.log('[whatsapp] mock transport ready — POST /whatsapp/simulate to feed messages.');
    startDistributionLoop(async ({ externalId, payload }) => {
      console.log(`[mock] would send ${payload.images.length} image(s) + text to ${externalId}`);
      return { messageId: `mock-${Date.now()}` };
    });
    startOutboxLoop(async (jid, text) => {
      console.log(`[mock] customer message → ${jid}: ${text.slice(0, 80)}`);
      return { messageId: `mock-${Date.now()}` };
    });
    return;
  }

  let baileys: any;
  try {
    baileys = await import(PACKAGE);
  } catch {
    console.error(
      [
        `[whatsapp] dependency "${PACKAGE}" is not installed.`,
        '',
        '  npm i @whiskeysockets/baileys',
        '',
        'Until then you can exercise the exact same code path with:',
        '  POST /whatsapp/simulate   (admin token)',
        'or run the worker with WHATSAPP_TRANSPORT=mock',
      ].join('\n'),
    );
    process.exitCode = 2;
    return;
  }

  const makeWASocket = baileys.default?.makeWASocket ?? baileys.makeWASocket;
  const { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = baileys;
  const boomPackage = '@hapi/boom';
  let Boom: { statusCode?: Record<string, number> } | undefined;
  try {
    Boom = (await import(boomPackage)).Boom;
  } catch {
    Boom = undefined;
  }
  void DisconnectReason;

  mkdirSync(SESSION_DIR, { recursive: true });
  const { state, saveCreds } = await useMultiFileAuthState(SESSION_DIR);
  const version = fetchLatestBaileysVersion
    ? (await fetchLatestBaileysVersion()).version
    : undefined;

  const logger = pino({ level: process.env.LOG_LEVEL ?? 'info' });

  const sock = makeWASocket({
    version,
    auth: state,
    logger,
    printQRInTerminal: true,
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (update: any) => {
    const { connection, lastDisconnect, qr } = update;
    if (qr) console.log('[whatsapp] scan this QR with the bot phone:', qr);
    if (connection === 'connecting') await setSession('connecting');
    if (connection === 'open') {
      await setSession('connected');
      const me = sock.user?.id ? String(sock.user.id).split(':')[0] : null;
      if (me) {
        await prisma.whatsapp_sessions.updateMany({
          where: { label: LABEL },
          data: { phone_number: me.replace(/\D/g, '') },
        });
      }
      console.log('[whatsapp] connected');
    }
    if (connection === 'close') {
      const statusCode = lastDisconnect?.error?.output?.statusCode;
      const loggedOut =
        Boom && statusCode === Boom.statusCode?.LOGGED_OUT ? true : statusCode === 401;
      await setSession(loggedOut ? 'disconnected' : 'error', String(lastDisconnect?.error ?? ''));
      if (loggedOut) {
        console.error('[whatsapp] logged out — delete the session folder and restart to re-link.');
        process.exit(1);
      }
      console.log('[whatsapp] connection closed, reconnecting in 3s…');
      setTimeout(() => {
        void main();
      }, 3000);
    }
  });

  sock.ev.on('messages.upsert', async (event: any) => {    if (event.type !== 'notify') return;

    for (const message of event.messages ?? []) {
      try {
        const chatJid: string | undefined = message.key?.remoteJid ?? undefined;
        if (!chatJid || chatJid === 'status@broadcast') continue;

        const text =
          message.message?.conversation ??
          message.message?.extendedTextMessage?.text ??
          message.message?.imageMessage?.caption ??
          '';

        const isGroup = chatJid.endsWith('@g.us');
        const senderJid: string = isGroup
          ? message.key?.participant ?? chatJid
          : chatJid;

        const result = await handleInbound(
          {
            waMessageId: String(message.key?.id ?? `${chatJid}-${Date.now()}`),
            chatJid,
            senderJid,
            text,
            isGroup,
            fromMe: Boolean(message.key?.fromMe),
            timestamp: Number(message.messageTimestamp ?? 0) * 1000,
            pushName: message.pushName ?? undefined,
          },
          async (jid, body) => {
            await sock.sendMessage(jid, { text: body });
          },
          { type: 'system', id: null },
        );

        if (result.status === 'failed') {
          console.error('[whatsapp] handler failed:', result.error);
        }
      } catch (error) {
        console.error('[whatsapp] unexpected message error:', error);
      }
    }
  });

  startDistributionLoop(async ({ externalId, payload }) => {
    let lastId: string | undefined;

    if (payload.images.length) {
      for (const [index, url] of payload.images.entries()) {
        const sent = await sock.sendMessage(externalId, {
          image: { url },
          caption: index === 0 ? payload.text : undefined,
        });
        lastId = sent?.key?.id ?? lastId;
      }
    } else {
      const sent = await sock.sendMessage(externalId, { text: payload.text });
      lastId = sent?.key?.id;
    }

    return { messageId: lastId };
  });

  startOutboxLoop(async (jid, text) => {
    const sent = await sock.sendMessage(jid, { text });
    return { messageId: sent?.key?.id };
  });
}

/** Sends queued customer updates (order status, reminders) via the same socket. */
function startOutboxLoop(send: (jid: string, text: string) => Promise<unknown>) {
  let busy = false;

  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const processed = await drainOutbox(send, { max: 15 });
      const failed = processed.filter((item) => item.status !== 'sent');
      if (processed.length) {
        console.log(
          `[whatsapp] outbox: ${processed.length - failed.length} sent, ${failed.length} retry/failed`,
        );
      }
    } catch (error) {
      console.error('[whatsapp] outbox loop error:', error);
    } finally {
      busy = false;
    }
  };

  setInterval(() => {
    void tick();
  }, 5000);
  void tick();
}

/** Polls the outbound queue with the same socket that receives messages. */
function startDistributionLoop(send: DistributionSender) {
  const tick = async () => {
    try {
      const processed = await drainQueue(send, { max: 10 });
      if (processed.length) {
        console.log(`[whatsapp] distribution: processed ${processed.length} job(s)`);
      }
    } catch (error) {
      console.error('[whatsapp] distribution loop error:', error);
    }
  };

  setInterval(() => {
    void tick();
  }, 5000);
  void tick();
}

main().catch(async (error) => {
  console.error('[whatsapp] fatal:', error);
  await setSession('error', error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

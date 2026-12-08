// Conexão com o WhatsApp (login por QR code ou código de pareamento) usando Baileys
import fs from "node:fs";
import path from "node:path";
import pino from "pino";
import QRCode from "qrcode";
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  isJidBroadcast,
  isJidGroup,
  isJidStatusBroadcast,
  isJidNewsletter,
  useMultiFileAuthState,
} from "baileys";
import { DATA_DIR, addMessage, getChat, getSettings, patchChat } from "./store.js";
import { generateReply } from "./ai.js";

const AUTH_DIR = path.join(DATA_DIR, "auth");
const logger = pino({ level: process.env.LOG_LEVEL || "warn" });

export const state = {
  status: "desconectado", // desconectado | aguardando_qr | conectando | conectado
  qrDataUrl: null,
  pairingCode: null,
  me: null,
  lastError: null,
};

let sock = null;
let pairingPhone = null; // se definido, pede código de pareamento em vez de QR
const sentByBot = new Set(); // ids de mensagens enviadas pelo bot (para distinguir das suas)
const pending = new Map(); // jid -> timer (agrupa mensagens seguidas do cliente)
const busy = new Set(); // jids com resposta em andamento

function extractText(message) {
  if (!message) return null;
  const m = message.ephemeralMessage?.message || message.viewOnceMessage?.message || message;
  if (m.conversation) return m.conversation;
  if (m.extendedTextMessage?.text) return m.extendedTextMessage.text;
  if (m.imageMessage) return m.imageMessage.caption || "[cliente enviou uma imagem]";
  if (m.videoMessage) return m.videoMessage.caption || "[cliente enviou um vídeo]";
  if (m.documentMessage) return `[cliente enviou um documento: ${m.documentMessage.fileName || "arquivo"}]`;
  if (m.audioMessage) return "[cliente enviou um áudio — você não consegue ouvir; peça para escrever]";
  if (m.stickerMessage) return "[cliente enviou uma figurinha]";
  if (m.locationMessage) return "[cliente enviou uma localização]";
  if (m.contactMessage) return "[cliente enviou um contato]";
  if (m.buttonsResponseMessage) return m.buttonsResponseMessage.selectedDisplayText;
  if (m.listResponseMessage) return m.listResponseMessage.title;
  return null; // reações, mensagens de protocolo etc. são ignoradas
}

function phoneFromJid(jid) {
  return jid?.endsWith("@s.whatsapp.net") ? jid.split("@")[0] : "";
}

export async function connect() {
  fs.mkdirSync(AUTH_DIR, { recursive: true });
  const { state: authState, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));

  state.status = "conectando";
  sock = makeWASocket({
    version,
    auth: authState,
    logger,
    browser: ["Assistente de Atendimento", "Chrome", "1.0"],
    markOnlineOnConnect: false, // assim você continua recebendo notificações no celular
    syncFullHistory: false,
  });

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("connection.update", async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      state.status = "aguardando_qr";
      state.qrDataUrl = await QRCode.toDataURL(qr, { margin: 1, width: 300 });
      if (pairingPhone && !sock.authState.creds.registered && !state.pairingCode) {
        try {
          state.pairingCode = await sock.requestPairingCode(pairingPhone);
        } catch (e) {
          state.lastError = "Falha ao gerar código de pareamento: " + e.message;
        }
      }
    }

    if (connection === "open") {
      state.status = "conectado";
      state.qrDataUrl = null;
      state.pairingCode = null;
      state.lastError = null;
      pairingPhone = null;
      state.me = { id: sock.user?.id, name: sock.user?.name };
      console.log(`✅ WhatsApp conectado: ${sock.user?.id}`);
    }

    if (connection === "close") {
      const code = lastDisconnect?.error?.output?.statusCode;
      state.me = null;
      if (code === DisconnectReason.loggedOut) {
        console.log("WhatsApp desconectado (logout). Gere um novo QR no painel.");
        fs.rmSync(AUTH_DIR, { recursive: true, force: true });
        state.status = "desconectado";
        state.qrDataUrl = null;
        state.pairingCode = null;
        setTimeout(connect, 1000); // gera um QR novo
      } else {
        state.status = "conectando";
        if (lastDisconnect?.error) state.lastError = "Reconectando: " + lastDisconnect.error.message;
        setTimeout(connect, 3000); // reconecta automaticamente
      }
    }
  });

  sock.ev.on("messages.upsert", ({ messages, type }) => {
    if (type !== "notify") return;
    for (const msg of messages) handleIncoming(msg).catch((e) => console.error("Erro ao processar mensagem:", e));
  });
}

async function handleIncoming(msg) {
  const jid = msg.key.remoteJid;
  if (!jid || isJidBroadcast(jid) || isJidStatusBroadcast(jid) || isJidNewsletter(jid)) return;
  const settings = getSettings();
  if (settings.ignoreGroups && isJidGroup(jid)) return;

  const text = extractText(msg.message);
  if (!text) return;

  if (msg.key.fromMe) {
    // Mensagem enviada por você (celular/WhatsApp Web): pausa o bot neste chat.
    if (sentByBot.has(msg.key.id)) return;
    addMessage(jid, "human", text, {
      pausedUntil: Date.now() + settings.humanPauseMinutes * 60_000,
    });
    return;
  }

  const chat = addMessage(jid, "customer", text);
  if (msg.pushName) chat.name = msg.pushName;
  if (!chat.phone) chat.phone = phoneFromJid(msg.key.remoteJidAlt) || phoneFromJid(jid);

  // Espera alguns segundos: o cliente costuma mandar várias mensagens seguidas
  clearTimeout(pending.get(jid));
  pending.set(
    jid,
    setTimeout(() => {
      pending.delete(jid);
      replyTo(jid).catch((e) => console.error("Erro ao responder:", e));
    }, settings.replyDelaySeconds * 1000),
  );
}

async function replyTo(jid) {
  const settings = getSettings();
  const chat = getChat(jid);
  if (!settings.botEnabled) return;
  if (chat.pausedUntil > Date.now()) return;
  if (chat.needsHuman) return;
  if (busy.has(jid)) {
    // já está respondendo; tenta de novo quando terminar
    setTimeout(() => replyTo(jid), 2000);
    return;
  }
  busy.add(jid);
  try {
    await sock.sendPresenceUpdate("composing", jid).catch(() => {});
    const reply = await generateReply(chat);
    await sock.sendPresenceUpdate("paused", jid).catch(() => {});
    if (!reply) return;
    // se você assumiu a conversa enquanto o Claude pensava, não envia
    if (getChat(jid).pausedUntil > Date.now()) return;
    await sendText(jid, reply.text, "bot");
    if (reply.handoff) patchChat(jid, { needsHuman: true });
  } catch (e) {
    state.lastError = `Erro da IA: ${e.message}`;
    console.error("Erro ao gerar resposta:", e);
  } finally {
    busy.delete(jid);
  }
}

/** Envia texto. role "bot" = resposta automática; "human" = enviado pelo painel. */
export async function sendText(jid, text, role = "human") {
  if (!sock || state.status !== "conectado") throw new Error("WhatsApp não está conectado");
  const sent = await sock.sendMessage(jid, { text });
  if (sent?.key?.id) {
    sentByBot.add(sent.key.id);
    if (sentByBot.size > 5000) sentByBot.delete(sentByBot.values().next().value);
  }
  const extra = role === "human" ? { pausedUntil: Date.now() + getSettings().humanPauseMinutes * 60_000 } : {};
  addMessage(jid, role, text, extra);
}

/** Troca para login por código de pareamento (digitado no celular, sem câmera). */
export async function usePairingCode(phone) {
  const digits = String(phone).replace(/\D/g, "");
  if (digits.length < 10) throw new Error("Informe o número com DDI e DDD, ex.: 5511999998888");
  pairingPhone = digits;
  state.pairingCode = null;
  if (sock && !sock.authState.creds.registered) {
    state.pairingCode = await sock.requestPairingCode(digits);
  }
  return state.pairingCode;
}

export async function logout() {
  if (sock) await sock.logout().catch(() => {});
  // o evento "close" com loggedOut limpa a sessão e gera um novo QR
}

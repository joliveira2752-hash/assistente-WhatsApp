// WhatsApp Cloud API (oficial da Meta): webhook de entrada e envio de mensagens
import crypto from "node:crypto";
import {
  addMessage,
  firstTimeSeen,
  getChat,
  getLastCustomerMessage,
  getSettings,
  patchChat,
  setLastCustomerMessage,
} from "./store.js";
import { generateReply } from "./ai.js";

const GRAPH_VERSION = process.env.GRAPH_API_VERSION || "v24.0";
const TOKEN = () => process.env.WHATSAPP_TOKEN;
const PHONE_NUMBER_ID = () => process.env.WHATSAPP_PHONE_NUMBER_ID;

async function graph(pathname, { method = "GET", body } = {}) {
  if (!TOKEN() || !PHONE_NUMBER_ID()) throw new Error("WHATSAPP_TOKEN e WHATSAPP_PHONE_NUMBER_ID não configurados");
  const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${pathname}`, {
    method,
    headers: { Authorization: `Bearer ${TOKEN()}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = data.error || {};
    const err = new Error(translateError(e) || e.message || `Erro ${res.status} da API do WhatsApp`);
    err.code = e.code;
    throw err;
  }
  return data;
}

function translateError(e) {
  switch (e.code) {
    case 131047:
      return "Passaram mais de 24h desde a última mensagem do cliente. Pela regra do WhatsApp, só dá para responder com um modelo aprovado (template).";
    case 190:
      return "Token do WhatsApp inválido ou expirado (WHATSAPP_TOKEN). Gere um token permanente no painel da Meta.";
    case 131030:
      return "Número de destino não está na lista de números de teste do app na Meta.";
    default:
      return null;
  }
}

/** Confere a assinatura X-Hub-Signature-256 que a Meta envia em cada webhook. */
export function validSignature(rawBody, header) {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret || !header?.startsWith("sha256=")) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  const got = header.slice(7);
  return got.length === expected.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}

export async function phoneInfo() {
  return graph(`${PHONE_NUMBER_ID()}?fields=display_phone_number,verified_name,quality_rating`);
}

function describe(msg) {
  switch (msg.type) {
    case "text": return msg.text?.body;
    case "image": return msg.image?.caption || "[cliente enviou uma imagem]";
    case "video": return msg.video?.caption || "[cliente enviou um vídeo]";
    case "document": return `[cliente enviou um documento: ${msg.document?.filename || "arquivo"}]`;
    case "audio": return "[cliente enviou um áudio]";
    case "sticker": return "[cliente enviou uma figurinha]";
    case "location": return `[cliente enviou uma localização${msg.location?.name ? ": " + msg.location.name : ""}]`;
    case "contacts": return "[cliente enviou um contato]";
    case "button": return msg.button?.text;
    case "interactive": return msg.interactive?.button_reply?.title || msg.interactive?.list_reply?.title;
    default: return null; // reações, mensagens de sistema etc. são ignoradas
  }
}

/** Extrai as mensagens recebidas do corpo do webhook. */
export function parseWebhook(body) {
  const out = [];
  for (const entry of body?.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      if (value.metadata?.phone_number_id && PHONE_NUMBER_ID() && value.metadata.phone_number_id !== PHONE_NUMBER_ID()) continue;
      const names = Object.fromEntries((value.contacts || []).map((c) => [c.wa_id, c.profile?.name]));
      for (const msg of value.messages || []) {
        const text = describe(msg);
        if (!text) continue;
        out.push({ id: msg.id, waId: msg.from, name: names[msg.from] || "", text });
      }
    }
  }
  return out;
}

/** Salva a mensagem e, se for o caso, responde com o Claude. Roda depois que a Meta já recebeu o "200 OK". */
export async function handleIncoming({ id, waId, name, text }) {
  if (!(await firstTimeSeen(id))) return; // webhook repetido
  await addMessage(waId, "customer", text, { name, id });
  await setLastCustomerMessage(waId, id);

  const settings = await getSettings();
  if (!settings.botEnabled) return;

  // marca como lida e mostra "digitando…"
  graph(`${PHONE_NUMBER_ID()}/messages`, {
    method: "POST",
    body: { messaging_product: "whatsapp", status: "read", message_id: id, typing_indicator: { type: "text" } },
  }).catch(() => {});

  // espera alguns segundos; se o cliente mandou outra mensagem nesse tempo, quem responde é a execução da última
  await new Promise((r) => setTimeout(r, settings.replyDelaySeconds * 1000));
  if ((await getLastCustomerMessage(waId)) !== id) return;

  const chat = await getChat(waId, { withMessages: true, limit: settings.historyLimit });
  if (chat.pausedUntil > Date.now() || chat.needsHuman) return;

  const reply = await generateReply(chat, settings);
  if (!reply) return;

  // se você respondeu pelo painel ou chegou mensagem nova enquanto o Claude pensava, não envia
  const now = await getChat(waId);
  if (now.pausedUntil > Date.now()) return;
  if ((await getLastCustomerMessage(waId)) !== id) return;

  await sendText(waId, reply.text, "bot");
  if (reply.handoff) await patchChat(waId, { needsHuman: true });
}

/** role "bot" = resposta automática; "human" = enviado por você pelo painel (pausa o bot). */
export async function sendText(waId, text, role = "human") {
  await graph(`${PHONE_NUMBER_ID()}/messages`, {
    method: "POST",
    body: { messaging_product: "whatsapp", recipient_type: "individual", to: waId, type: "text", text: { body: text, preview_url: false } },
  });
  const extra = {};
  if (role === "human") extra.pausedUntil = Date.now() + (await getSettings()).humanPauseMinutes * 60_000;
  await addMessage(waId, role, text, extra);
}

// Persistência simples em arquivos JSON dentro de ./data
import fs from "node:fs";
import path from "node:path";

// Em hospedagens (ex.: Railway) aponte DATA_DIR para o volume persistente
export const DATA_DIR = path.resolve(process.env.DATA_DIR || "data");
fs.mkdirSync(DATA_DIR, { recursive: true });

const SETTINGS_FILE = path.join(DATA_DIR, "settings.json");
const CHATS_FILE = path.join(DATA_DIR, "chats.json");

const DEFAULT_SETTINGS = {
  botEnabled: true,
  businessName: "Minha Empresa",
  instructions:
    "Você é o assistente virtual de atendimento da empresa. Seja cordial, objetivo e responda em português do Brasil.\n" +
    "Responda apenas com base nas informações abaixo. Se não souber, diga que vai chamar um atendente.",
  knowledge:
    "Horário de atendimento: segunda a sexta, 9h às 18h.\n" +
    "Endereço: (preencha)\n" +
    "Produtos/serviços e preços: (preencha)\n" +
    "Formas de pagamento: Pix, cartão.",
  humanPauseMinutes: 60, // quanto tempo o bot fica pausado num chat quando você responde manualmente
  replyDelaySeconds: 4, // espera o cliente terminar de digitar várias mensagens seguidas
  historyLimit: 30, // quantas mensagens recentes o Claude vê
  ignoreGroups: true,
};

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  const tmp = file + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

let settings = { ...DEFAULT_SETTINGS, ...readJson(SETTINGS_FILE, {}) };
let chats = readJson(CHATS_FILE, {});

let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => writeJson(CHATS_FILE, chats), 500);
}

export function getSettings() {
  return settings;
}

export function updateSettings(patch) {
  const allowed = Object.keys(DEFAULT_SETTINGS);
  for (const key of allowed) {
    if (patch[key] === undefined) continue;
    const def = DEFAULT_SETTINGS[key];
    if (typeof def === "boolean") settings[key] = Boolean(patch[key]);
    else if (typeof def === "number") {
      const n = Number(patch[key]);
      if (Number.isFinite(n) && n >= 0) settings[key] = n;
    } else settings[key] = String(patch[key]);
  }
  writeJson(SETTINGS_FILE, settings);
  return settings;
}

export function getChat(jid) {
  if (!chats[jid]) {
    chats[jid] = {
      jid,
      name: "",
      phone: "",
      messages: [],
      pausedUntil: 0, // bot pausado neste chat até este timestamp
      needsHuman: false, // cliente pediu/precisa de atendente
      unread: 0,
      updatedAt: Date.now(),
    };
  }
  return chats[jid];
}

/** role: "customer" | "bot" | "human" */
export function addMessage(jid, role, text, extra = {}) {
  const chat = getChat(jid);
  chat.messages.push({ role, text, at: Date.now() });
  if (chat.messages.length > 500) chat.messages.splice(0, chat.messages.length - 500);
  chat.updatedAt = Date.now();
  if (role === "customer") chat.unread += 1;
  Object.assign(chat, extra);
  scheduleSave();
  return chat;
}

export function patchChat(jid, patch) {
  const chat = getChat(jid);
  Object.assign(chat, patch);
  scheduleSave();
  return chat;
}

export function listChats() {
  return Object.values(chats)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map(({ messages, ...rest }) => ({
      ...rest,
      lastMessage: messages.at(-1) ?? null,
    }));
}

export function chatExists(jid) {
  return Boolean(chats[jid]);
}

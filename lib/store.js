// Armazenamento: Upstash Redis (na Vercel) ou memória (só para testes locais)
import { Redis } from "@upstash/redis";

export const DEFAULT_SETTINGS = {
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
  humanPauseMinutes: 60, // quanto tempo o bot fica pausado num chat quando você responde pelo painel
  replyDelaySeconds: 4, // espera o cliente terminar de mandar várias mensagens seguidas
  historyLimit: 30, // quantas mensagens recentes o Claude vê
};

const MAX_MESSAGES = 300;

export const hasRedis = Boolean(
  (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL) &&
    (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN),
);

/** Implementação mínima em memória com a mesma interface usada abaixo. */
function memoryRedis() {
  const kv = new Map();
  const get = (k, def) => (kv.has(k) ? kv.get(k) : def);
  return {
    async get(k) { return get(k, null); },
    async set(k, v, opts = {}) {
      if (opts.nx && kv.has(k)) return null;
      kv.set(k, v);
      return "OK";
    },
    async hgetall(k) { const h = get(k, null); return h ? { ...h } : null; },
    async hset(k, obj) { kv.set(k, { ...get(k, {}), ...obj }); return 1; },
    async hincrby(k, f, n) { const h = get(k, {}); h[f] = Number(h[f] || 0) + n; kv.set(k, h); return h[f]; },
    async rpush(k, ...vals) { const l = get(k, []); l.push(...vals); kv.set(k, l); return l.length; },
    async ltrim(k, start) { const l = get(k, []); kv.set(k, l.slice(start < 0 ? Math.max(l.length + start, 0) : start)); return "OK"; },
    async lrange(k, start) { const l = get(k, []); return l.slice(start < 0 ? Math.max(l.length + start, 0) : start); },
    async zadd(k, { score, member }) { const z = get(k, new Map()); z.set(member, score); kv.set(k, z); return 1; },
    async zrange(k, start, stop, opts = {}) {
      const z = [...get(k, new Map()).entries()].sort((a, b) => (opts.rev ? b[1] - a[1] : a[1] - b[1]));
      return z.slice(start, stop + 1).map(([m]) => m);
    },
    async exists(k) { return kv.has(k) ? 1 : 0; },
  };
}

// Em produção na Vercel o Redis é obrigatório (a memória some entre execuções).
const memoryAllowed = !process.env.VERCEL;
const redis = hasRedis ? Redis.fromEnv() : memoryAllowed ? memoryRedis() : null;

function db() {
  if (!redis) throw new Error("Banco de dados não configurado: conecte o Upstash Redis ao projeto na Vercel (Storage).");
  return redis;
}

// Upstash devolve JSON já convertido; em memória guardamos objetos. Normaliza os dois casos.
const parse = (v) => (typeof v === "string" ? JSON.parse(v) : v);

// ---------- Configurações ----------
export async function getSettings() {
  const saved = parse(await db().get("settings")) || {};
  return { ...DEFAULT_SETTINGS, ...saved };
}

export async function updateSettings(patch) {
  const settings = await getSettings();
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (patch[key] === undefined) continue;
    const def = DEFAULT_SETTINGS[key];
    if (typeof def === "boolean") settings[key] = Boolean(patch[key]);
    else if (typeof def === "number") {
      const n = Number(patch[key]);
      if (Number.isFinite(n) && n >= 0) settings[key] = n;
    } else settings[key] = String(patch[key]);
  }
  await db().set("settings", JSON.stringify(settings));
  return settings;
}

// ---------- Conversas ----------
// chat:{waId}  -> hash com nome, telefone, pausa etc.
// msgs:{waId}  -> lista de mensagens (JSON)
// chats        -> sorted set (waId, última atividade)

function normalizeChat(waId, h) {
  h = h || {};
  return {
    waId,
    name: String(h.name ?? ""),
    pausedUntil: Number(h.pausedUntil || 0),
    needsHuman: h.needsHuman === true || h.needsHuman === "1" || h.needsHuman === 1,
    unread: Number(h.unread || 0),
    updatedAt: Number(h.updatedAt || 0),
    lastText: String(h.lastText ?? ""),
    lastRole: String(h.lastRole ?? ""),
  };
}

export async function getChat(waId, { withMessages = false, limit = MAX_MESSAGES } = {}) {
  const chat = normalizeChat(waId, await db().hgetall(`chat:${waId}`));
  if (withMessages) chat.messages = (await db().lrange(`msgs:${waId}`, -limit, -1)).map(parse);
  return chat;
}

export async function chatExists(waId) {
  return (await db().exists(`chat:${waId}`)) === 1;
}

export async function patchChat(waId, patch) {
  const data = {};
  for (const [k, v] of Object.entries(patch)) data[k] = typeof v === "boolean" ? (v ? "1" : "0") : v;
  await db().hset(`chat:${waId}`, data);
}

/** role: "customer" | "bot" | "human" */
export async function addMessage(waId, role, text, extra = {}) {
  const now = Date.now();
  const r = db();
  await r.rpush(`msgs:${waId}`, JSON.stringify({ role, text, at: now, ...(extra.id ? { id: extra.id } : {}) }));
  await r.ltrim(`msgs:${waId}`, -MAX_MESSAGES, -1);
  const meta = { updatedAt: now, lastText: text.slice(0, 200), lastRole: role };
  if (extra.name) meta.name = extra.name;
  if (extra.pausedUntil !== undefined) meta.pausedUntil = extra.pausedUntil;
  await patchChat(waId, meta);
  if (role === "customer") await r.hincrby(`chat:${waId}`, "unread", 1);
  await r.zadd("chats", { score: now, member: waId });
}

export async function listChats(limit = 200) {
  const ids = await db().zrange("chats", 0, limit - 1, { rev: true });
  return Promise.all(ids.map((id) => getChat(id)));
}

/** Retorna true só na primeira vez que vê este id (a Meta pode reenviar o mesmo webhook). */
export async function firstTimeSeen(messageId) {
  const ok = await db().set(`seen:${messageId}`, "1", { nx: true, ex: 3 * 24 * 3600 });
  return ok === "OK";
}

/** Guarda o id da última mensagem do cliente (usado para agrupar mensagens seguidas). */
export async function setLastCustomerMessage(waId, messageId) {
  await db().set(`last:${waId}`, messageId, { ex: 24 * 3600 });
}

export async function getLastCustomerMessage(waId) {
  return db().get(`last:${waId}`);
}

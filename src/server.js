// Painel web + API
import crypto from "node:crypto";
import path from "node:path";
import express from "express";
import { chatExists, getChat, getSettings, listChats, patchChat, updateSettings } from "./store.js";
import { connect, logout, sendText, state, usePairingCode } from "./whatsapp.js";

const PORT = Number(process.env.PORT || 3000);
// Em hospedagens (Railway etc.) o painel precisa escutar em 0.0.0.0
const ON_PLATFORM = Boolean(process.env.RAILWAY_ENVIRONMENT_NAME || process.env.RAILWAY_ENVIRONMENT || process.env.RENDER);
const HOST = process.env.HOST || (ON_PLATFORM ? "0.0.0.0" : "127.0.0.1");
const PASSWORD = process.env.PANEL_PASSWORD;

if (!PASSWORD || PASSWORD === "troque-esta-senha") {
  console.error("Defina a variável PANEL_PASSWORD (no .env ou nas variáveis da hospedagem). Quem acessa o painel controla seu WhatsApp.");
  process.exit(1);
}

const app = express();
app.use(express.json({ limit: "1mb" }));

// Verificação de saúde (sem senha) usada pela hospedagem
app.get("/health", (req, res) => res.json({ ok: true }));

// Autenticação básica (usuário: admin)
app.use((req, res, next) => {
  const [scheme, encoded] = (req.headers.authorization || "").split(" ");
  if (scheme === "Basic" && encoded) {
    const [user, pass] = Buffer.from(encoded, "base64").toString().split(/:(.*)/s);
    const a = Buffer.from(String(pass));
    const b = Buffer.from(PASSWORD);
    if (user === "admin" && a.length === b.length && crypto.timingSafeEqual(a, b)) return next();
  }
  res.set("WWW-Authenticate", 'Basic realm="Assistente WhatsApp"').status(401).send("Login necessário");
});

app.use(express.static(path.resolve("public")));

const wrap = (fn) => (req, res) =>
  Promise.resolve(fn(req, res)).catch((e) => res.status(400).json({ error: e.message }));

app.get("/api/status", (req, res) => res.json(state));
app.post("/api/pairing-code", wrap(async (req, res) => res.json({ code: await usePairingCode(req.body.phone) })));
app.post("/api/logout", wrap(async (req, res) => { await logout(); res.json({ ok: true }); }));

app.get("/api/settings", (req, res) => res.json(getSettings()));
app.put("/api/settings", (req, res) => res.json(updateSettings(req.body || {})));

app.get("/api/chats", (req, res) => res.json(listChats()));
app.get("/api/chats/:jid", (req, res) => {
  if (!chatExists(req.params.jid)) return res.status(404).json({ error: "Chat não encontrado" });
  const chat = patchChat(req.params.jid, { unread: 0 });
  res.json(chat);
});
app.post("/api/chats/:jid/send", wrap(async (req, res) => {
  const text = String(req.body.text || "").trim();
  if (!text) throw new Error("Mensagem vazia");
  if (!chatExists(req.params.jid)) throw new Error("Chat não encontrado");
  await sendText(req.params.jid, text, "human");
  res.json(getChat(req.params.jid));
}));
// Liga/desliga o bot num chat específico
app.post("/api/chats/:jid/bot", wrap(async (req, res) => {
  if (!chatExists(req.params.jid)) throw new Error("Chat não encontrado");
  const on = Boolean(req.body.on);
  const chat = patchChat(req.params.jid, on
    ? { pausedUntil: 0, needsHuman: false }
    : { pausedUntil: Date.now() + 365 * 24 * 3600_000 });
  res.json(chat);
}));

app.listen(PORT, HOST, () => {
  console.log(`🖥️  Painel: http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}  (usuário: admin)`);
});

connect().catch((e) => {
  console.error("Falha ao iniciar o WhatsApp:", e);
  state.lastError = e.message;
});

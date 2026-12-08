// Webhook que a Meta chama quando chega mensagem no WhatsApp
import { waitUntil } from "@vercel/functions";
import { handleIncoming, parseWebhook, validSignature } from "../lib/whatsapp.js";

// GET: verificação feita uma vez pela Meta ao cadastrar o webhook
export function GET(request) {
  const url = new URL(request.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  if (mode === "subscribe" && token && token === process.env.WHATSAPP_VERIFY_TOKEN) {
    return new Response(challenge, { status: 200 });
  }
  return new Response("Token de verificação inválido", { status: 403 });
}

// POST: mensagens recebidas
export async function POST(request) {
  const raw = await request.text();
  if (!validSignature(raw, request.headers.get("x-hub-signature-256"))) {
    console.warn("Webhook com assinatura inválida (confira WHATSAPP_APP_SECRET)");
    return new Response("Assinatura inválida", { status: 401 });
  }
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("JSON inválido", { status: 400 });
  }
  // Responde 200 na hora (a Meta reenvia se demorar) e processa em segundo plano
  const tasks = parseWebhook(body).map((m) =>
    handleIncoming(m).catch((e) => console.error("Erro ao processar mensagem:", e)),
  );
  if (tasks.length) waitUntil(Promise.all(tasks));
  return new Response("OK", { status: 200 });
}

// Uma conversa: ver mensagens, responder como atendente, pausar/reativar o bot
import { protectedRoute, json, fail } from "../lib/http.js";
import { chatExists, getChat, patchChat } from "../lib/store.js";
import { sendText } from "../lib/whatsapp.js";

export const GET = protectedRoute(async (request, url) => {
  const waId = url.searchParams.get("id");
  if (!waId || !(await chatExists(waId))) return fail("Conversa não encontrada", 404);
  await patchChat(waId, { unread: 0 });
  return json(await getChat(waId, { withMessages: true }));
});

export const POST = protectedRoute(async (request, url) => {
  const waId = url.searchParams.get("id");
  if (!waId || !(await chatExists(waId))) return fail("Conversa não encontrada", 404);
  const body = await request.json().catch(() => ({}));

  if (body.action === "send") {
    const text = String(body.text || "").trim();
    if (!text) return fail("Mensagem vazia");
    try {
      await sendText(waId, text, "human");
    } catch (e) {
      return fail(e.message);
    }
  } else if (body.action === "bot") {
    await patchChat(waId, body.on
      ? { pausedUntil: 0, needsHuman: false }
      : { pausedUntil: Date.now() + 365 * 24 * 3600_000 });
  } else {
    return fail("Ação inválida");
  }
  return json(await getChat(waId, { withMessages: true }));
});

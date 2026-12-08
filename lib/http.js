// Utilitários das rotas da API: login do painel e respostas JSON
import crypto from "node:crypto";

export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

export const fail = (message, status = 400) => json({ error: message }, status);

/**
 * Senha do painel é opcional: sem a variável PANEL_PASSWORD, o painel abre sem login.
 * Com ela, o painel envia a senha no cabeçalho Authorization: Bearer <PANEL_PASSWORD>.
 */
export function checkAuth(request) {
  const password = process.env.PANEL_PASSWORD;
  if (!password) return null;
  const given = (request.headers.get("authorization") || "").replace(/^Bearer /, "");
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(password).digest();
  if (!given || !crypto.timingSafeEqual(a, b)) return fail("Senha incorreta", 401);
  return null;
}

/** Envolve uma rota: exige senha e transforma exceções em respostas de erro. */
export const protectedRoute = (fn) => async (request) => {
  const denied = checkAuth(request);
  if (denied) return denied;
  try {
    return await fn(request, new URL(request.url));
  } catch (e) {
    console.error(e);
    return fail(e.message, 500);
  }
};

// Situação da configuração (para a aba "Status" do painel)
import { protectedRoute, json } from "../lib/http.js";
import { hasRedis } from "../lib/store.js";
import { phoneInfo } from "../lib/whatsapp.js";

export const GET = protectedRoute(async (request, url) => {
  const env = {
    ANTHROPIC_API_KEY: Boolean(process.env.ANTHROPIC_API_KEY),
    WHATSAPP_TOKEN: Boolean(process.env.WHATSAPP_TOKEN),
    WHATSAPP_PHONE_NUMBER_ID: Boolean(process.env.WHATSAPP_PHONE_NUMBER_ID),
    WHATSAPP_VERIFY_TOKEN: Boolean(process.env.WHATSAPP_VERIFY_TOKEN),
    WHATSAPP_APP_SECRET: Boolean(process.env.WHATSAPP_APP_SECRET),
    REDIS: hasRedis,
  };
  let phone = null;
  let phoneError = null;
  if (env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID) {
    try {
      phone = await phoneInfo();
    } catch (e) {
      phoneError = e.message;
    }
  }
  return json({ env, phone, phoneError, webhookUrl: `${url.origin}/api/webhook` });
});

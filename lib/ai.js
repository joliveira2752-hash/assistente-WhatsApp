// Geração de respostas com o Claude
import Anthropic from "@anthropic-ai/sdk";

const client = new Anthropic(); // lê ANTHROPIC_API_KEY
const MODEL = process.env.MODEL || "claude-opus-5-5";

export const HANDOFF_TAG = "[[ATENDENTE]]";

function buildSystemPrompt(s) {
  return `Você é o assistente de atendimento da empresa "${s.businessName}" no WhatsApp.

## Instruções do dono do negócio
${s.instructions}

## Informações do negócio (base de conhecimento)
${s.knowledge}

## Como responder
- Escreva como uma mensagem de WhatsApp: curta, clara, natural. Sem títulos markdown; use *negrito* do WhatsApp só quando ajudar.
- Não invente preços, prazos, políticas ou dados que não estejam nas informações acima.
- O cliente pode mandar áudio, imagem ou documento; você só recebe uma descrição entre colchetes. Para áudios, peça gentilmente que escreva.
- Mensagens marcadas como do "atendente humano" no histórico foram enviadas pela equipe; mantenha coerência com elas.
- Se o cliente pedir para falar com uma pessoa, fizer uma reclamação séria, ou se você não puder resolver com as informações disponíveis, responda avisando que um atendente vai continuar a conversa e termine a mensagem com ${HANDOFF_TAG}.`;
}

/** Converte o histórico do chat no formato do Messages API (papéis alternados, começando por user). */
function toApiMessages(history) {
  const out = [];
  for (const m of history) {
    const role = m.role === "customer" ? "user" : "assistant";
    const text = m.role === "human" ? `(atendente humano) ${m.text}` : m.text;
    const last = out.at(-1);
    if (last && last.role === role) last.content += "\n" + text;
    else out.push({ role, content: text });
  }
  while (out.length && out[0].role !== "user") out.shift();
  return out;
}

/**
 * Gera a resposta para um chat.
 * @returns {Promise<{ text: string, handoff: boolean } | null>}
 */
export async function generateReply(chat, s) {
  const messages = toApiMessages(chat.messages.slice(-s.historyLimit));
  if (!messages.length || messages.at(-1).role !== "user") return null;

  const system = buildSystemPrompt(s);
  const contactLine = chat.name ? `\n\nNome do cliente no WhatsApp: ${chat.name}` : "";

  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: "low" }, // atendimento: respostas rápidas
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default", // se o modelo recusar, a API tenta outro modelo automaticamente
    system: [{ type: "text", text: system + contactLine, cache_control: { type: "ephemeral" } }],
    messages,
  });

  if (response.stop_reason === "refusal") {
    return {
      text: "Desculpe, não consigo ajudar com isso por aqui. Vou chamar um atendente para continuar.",
      handoff: true,
    };
  }

  let text = response.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();

  const handoff = text.includes(HANDOFF_TAG);
  text = text.replaceAll(HANDOFF_TAG, "").trim();
  if (!text) return null;
  return { text, handoff };
}

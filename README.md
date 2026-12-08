# 🤖 Assistente de Atendimento para WhatsApp

Uma IA (Claude) responde seus clientes no WhatsApp com base nas informações do seu negócio. Você acompanha e assume as conversas por um painel web.

Usa a **API oficial do WhatsApp (WhatsApp Cloud API, da Meta)** e roda na **Vercel**: cada `git push` no GitHub publica a versão nova sozinho.

```
Cliente manda mensagem → Meta chama /api/webhook na Vercel → Claude gera a resposta → resposta volta pela API da Meta
```

## O que ele faz

- **Respostas automáticas** com base no que você escrever em Configurações (horários, preços, produtos, políticas…)
- **Você assume quando quiser**: ao responder pelo painel, o bot fica pausado naquela conversa (60 min por padrão)
- **Transferência para humano**: quando o cliente pede um atendente ou a IA não sabe responder, a conversa fica marcada como *precisa de atendente* e o bot para nela
- Agrupa mensagens seguidas do cliente, marca como lida e mostra "digitando…"
- Painel sem login por padrão (senha opcional, veja abaixo)

## Colocar no ar (Vercel)

### 1. Projeto na Vercel
1. Em https://vercel.com → **Add New → Project** → importe o repositório `assistente-WhatsApp` do GitHub → **Deploy**.
2. No projeto, abra **Storage → Create Database → Upstash (Redis)** → crie no plano gratuito e conecte ao projeto. As variáveis do banco são criadas sozinhas.
3. Em **Settings → Environment Variables**, adicione `ANTHROPIC_API_KEY` (chave em https://platform.claude.com).

### 2. App na Meta
1. Em https://developers.facebook.com/apps → **Criar app** → tipo **Empresa/Business** → adicione o produto **WhatsApp**.
2. Em **WhatsApp → Configuração da API**:
   - copie o **ID do número de telefone** → variável `WHATSAPP_PHONE_NUMBER_ID`;
   - para testar, a Meta já dá um número de teste: em **Para**, adicione o seu celular (até 5 números de teste).
3. **Token permanente**: em https://business.facebook.com → **Configurações → Usuários do sistema** → **Adicionar** (função Admin) → **Atribuir ativos** (o seu app, com controle total) → **Gerar token** com as permissões `whatsapp_business_messaging` e `whatsapp_business_management` → variável `WHATSAPP_TOKEN`.
   *(O token temporário da tela de Configuração da API também funciona para um teste rápido, mas expira em 24h.)*
4. Em **Configurações do app → Básico**, copie a **Chave secreta do app** → variável `WHATSAPP_APP_SECRET`.
5. Invente uma senha qualquer → variável `WHATSAPP_VERIFY_TOKEN`.
6. Na Vercel, vá em **Deployments → ⋯ → Redeploy** para as variáveis valerem.

### 3. Ligar o webhook
1. Abra o painel (`https://SEU-PROJETO.vercel.app`) e vá na aba **Status**: todos os itens devem estar ✅. Copie o **endereço do webhook**.
2. Na Meta, em **WhatsApp → Configuração → Webhook → Editar**:
   - **URL de retorno de chamada**: o endereço copiado (`https://SEU-PROJETO.vercel.app/api/webhook`)
   - **Verificar token**: o mesmo valor de `WHATSAPP_VERIFY_TOKEN`
   - **Verificar e salvar**, e depois **Assinar** o campo **messages**.
3. Mande uma mensagem do seu celular para o número do app. Ela aparece em **Conversas** e o assistente responde. 🎉

### Usar o seu número de verdade
Depois de testar, em **WhatsApp → Configuração da API → Adicionar número de telefone** você registra o número da empresa. Ele precisa poder receber SMS/ligação para o código de verificação. A Meta também permite usar o mesmo número no app **WhatsApp Business** do celular ao mesmo tempo (recurso "coexistência"), com algumas limitações.

## Senha do painel (opcional)

Por padrão o painel abre direto, sem login. **Atenção:** assim, qualquer pessoa que descobrir o endereço consegue ler as conversas, responder como se fosse você e mudar as instruções do assistente.

Para proteger, crie na Vercel a variável `PANEL_PASSWORD` com a senha que quiser e faça um **Redeploy**. A partir daí o painel pede essa senha. Para tirar de novo, apague a variável e faça outro Redeploy.

## Regras do WhatsApp que valem aqui

- **Janela de 24h**: você (e o bot) podem responder livremente até 24h depois da última mensagem do cliente. Depois disso, só com um **modelo de mensagem aprovado** pela Meta (template). O painel avisa quando isso acontece.
- **Custo**: responder clientes dentro da janela de 24h é gratuito. Mensagens que a empresa inicia (templates de marketing, avisos) são cobradas pela Meta.
- Mensagens que você enviar pelo **celular** (se usar coexistência) não pausam o bot. Para assumir uma conversa, responda pelo painel ou clique em **Pausar bot neste chat**.

## Arquivos

| Arquivo | Função |
|---|---|
| `api/webhook.js` | Recebe as mensagens da Meta (confere a assinatura) |
| `api/status.js`, `api/settings.js`, `api/chats.js`, `api/chat.js` | API do painel (protegida pela senha) |
| `lib/whatsapp.js` | Envio pela API da Meta e lógica de resposta |
| `lib/ai.js` | Prompt e chamada ao Claude |
| `lib/store.js` | Conversas e configurações no Upstash Redis |
| `public/index.html` | Painel |

## Rodar no computador (opcional)

```bash
npm install
npm i -g vercel
vercel link && vercel env pull .env.local
vercel dev
```

Para a Meta conseguir chamar o webhook no seu computador, ele precisa de um endereço público (ex.: `ngrok http 3000`). Na prática, é mais simples testar direto na Vercel.

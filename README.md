# 🤖 Assistente de Atendimento para WhatsApp

Conecte o seu WhatsApp (por QR code, igual ao WhatsApp Web) e deixe uma IA (Claude) responder seus clientes automaticamente. Você acompanha e assume as conversas por um painel web.

## O que ele faz

- **Login do WhatsApp pelo painel**: QR code ou código de pareamento (sem câmera)
- **Respostas automáticas** com base nas informações do seu negócio (horários, preços, produtos, políticas…)
- **Você assume quando quiser**: se você responder pelo celular ou pelo painel, o bot fica pausado naquela conversa (60 min por padrão)
- **Transferência para humano**: quando o cliente pede um atendente ou a IA não sabe responder, a conversa fica marcada como *precisa de atendente* e o bot para nela
- Agrupa mensagens seguidas do cliente antes de responder, mostra "digitando…", ignora grupos (configurável)
- Painel protegido por senha

## Como rodar

Requisitos: **Node.js 22 ou mais novo** e uma chave da API da Anthropic (https://platform.claude.com).

```bash
npm install
cp .env.example .env     # depois edite o .env: ANTHROPIC_API_KEY e PANEL_PASSWORD
npm start
```

Abra **http://localhost:3000** (usuário `admin`, senha do `PANEL_PASSWORD`):

1. Aba **Conexão** → escaneie o QR code no celular (WhatsApp → Aparelhos conectados → Conectar um aparelho)
2. Aba **Configurações** → preencha o nome do negócio, as instruções e as informações do negócio → Salvar
3. Mande uma mensagem de outro número para testar. As conversas aparecem na aba **Conversas**.

A sessão fica salva em `data/auth`, então não precisa escanear de novo ao reiniciar. Para trocar de número, use **Desconectar WhatsApp**.

## Colocar no ar 24h

O assistente só responde enquanto o programa estiver rodando, conectado ao WhatsApp. Por isso ele precisa de uma hospedagem que **mantenha um programa Node.js ligado o tempo todo** e que **guarde arquivos** (a sessão do WhatsApp fica em `data/auth`).

> ❌ **Vercel, Netlify e similares não funcionam**: elas ligam o código só por alguns segundos a cada acesso e apagam os arquivos. O resultado é o erro `500 FUNCTION_INVOCATION_FAILED`.

### Railway (recomendado)

1. Entre em https://railway.com e faça login com o GitHub.
2. **New Project → Deploy from GitHub repo** → escolha `assistente-WhatsApp`.
3. No serviço criado, abra a aba **Variables** e adicione:
   | Variável | Valor |
   |---|---|
   | `ANTHROPIC_API_KEY` | sua chave da Anthropic |
   | `PANEL_PASSWORD` | uma senha forte para o painel |
   | `DATA_DIR` | `/data` |
4. Crie o disco que guarda a sessão: clique com o botão direito no serviço (ou use o atalho `Ctrl/⌘ + K`) → **Attach volume** → em *Mount path* coloque `/data`.
5. Na aba **Settings → Networking**, clique em **Generate Domain**. Esse é o endereço do seu painel.
6. Abra o endereço, entre com usuário `admin` e a senha do `PANEL_PASSWORD`, e escaneie o QR code.

O arquivo `railway.json` já configura o comando de início, a verificação de saúde (`/health`) e o reinício automático em caso de falha. Cada `git push` no GitHub publica a nova versão sozinho, e o WhatsApp continua conectado porque a sessão fica no volume.

> Mantenha **1 réplica** só: duas cópias ligadas ao mesmo tempo derrubam a conexão do WhatsApp.

### Servidor próprio (VPS) ou computador sempre ligado

```bash
npm install -g pm2 && pm2 start npm --name assistente -- start && pm2 save
```

Para acessar o painel de outra máquina, use `HOST=0.0.0.0` no `.env` e, de preferência, coloque HTTPS na frente (Nginx/Caddy).

## Arquivos

| Arquivo | Função |
|---|---|
| `src/whatsapp.js` | Conexão com o WhatsApp (Baileys), recebimento e envio de mensagens |
| `src/ai.js` | Prompt e chamada ao Claude |
| `src/store.js` | Configurações e conversas salvas em `data/` (JSON) |
| `src/server.js` | Painel web e API |
| `public/index.html` | Interface do painel |

## ⚠️ Importante

Este projeto usa a biblioteca **Baileys**, que se conecta como um "aparelho conectado" do WhatsApp. Ela **não é oficial**: automações assim vão contra os Termos de Uso do WhatsApp e o número pode ser **banido**, principalmente se mandar mensagens em massa ou para quem não te chamou. Recomendações:

- Use para **responder** clientes que te procuraram, nunca para disparos.
- Se possível, teste primeiro com um número secundário.
- Para operação grande ou crítica, o caminho oficial é a **WhatsApp Business Platform (Cloud API)** da Meta; a parte de IA (`src/ai.js`) pode ser reaproveitada.

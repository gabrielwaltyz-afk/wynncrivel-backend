# Backend do Wynncrível (proxy da API do Wynncraft)

Backendzinho próprio para o Wynncrível conseguir sincronizar ao vivo pelo link
público. Hoje a API oficial do Wynncraft recusa (erro 403) as consultas que
saem do servidor do link público. Este backend roda em outro lugar (Vercel,
plano gratuito) e faz a consulta por vocês, direto na API oficial — sem relays
de terceiros.

## O que ele faz

- `GET /health` → responde `{ "ok": true, ... }` (só pra saber se está no ar)
- `GET /player/<nickOuUuid>` → consulta `https://api.wynncraft.com/v3/player/<id>`
  e devolve o JSON com o mesmo status que a API respondeu
- Token opcional, nesta ordem:
  1. o token que o app mandar no cabeçalho `Authorization: Bearer ...`
     (o campo "Token da API" que já existe no Wynncrível);
  2. a variável `WYNN_API_TOKEN` configurada no servidor (veja abaixo).
  O token nunca aparece em log nem em resposta.
- Só aceita GET, valida o nick/UUID, tem timeout de 8s, cache de 60s e limite
  de 30 requisições por minuto por IP.
- CORS liberado só para `muse.ai` e subdomínios (dá pra mudar com a
  variável `ALLOWED_ORIGINS`).

## Por que Vercel?

- Plano **Hobby é grátis** (uso pessoal), sem cartão: 1 milhão de invocações
  de função por mês — vocês vão usar umas dezenas por dia.
- As funções rodam fora da Cloudflare (região padrão `iad1`, nos EUA), ou
  seja, a consulta sai de um endereço diferente do que está tomando 403 hoje.
- Deploy é importar o repositório e clicar em Deploy. Sem servidor pra manter.

> Não dá pra garantir 100% que a API vai aceitar o endereço da Vercel — mas é
> um endereço diferente, e é exatamente esse o teste. Se mesmo assim der 403,
> o corpo da resposta (que o backend devolve fielmente) mostra o motivo, e aí
> o caminho é perguntar no Discord de desenvolvedores do Wynncraft.

## Deploy passo a passo (uns 5 minutos)

Você vai precisar de uma conta gratuita no **GitHub** e uma na **Vercel**.
Ninguém precisa mandar senha ou token no chat — tudo é digitado direto nos
sites oficiais.

### 1. Subir esta pasta para o GitHub

1. Entre em <https://github.com> e crie uma conta (se ainda não tiver).
2. Clique em **New repository**, dê um nome (ex.: `wynncrivel-backend`),
   deixe **Private** se quiser, e clique em **Create repository**.
3. Na página do repositório vazio, clique em **uploading an existing file**.
4. Arraste **todo o conteúdo desta pasta** (`wynncrivel-backend`) para a área
   de upload — incluindo as pastinhas `api` e `lib`. (Não precisa subir o
   arquivo `.env`, se existir; ele nunca deve ir pro GitHub.)
5. Clique em **Commit changes**.

### 2. Publicar na Vercel

1. Entre em <https://vercel.com> e clique em **Sign Up**. O jeito mais fácil
   é **Continue with GitHub** (usa a conta que você acabou de criar).
2. Escolha o plano **Hobby** (grátis).
3. No painel, clique em **Add New… → Project**.
4. Encontre o repositório `wynncrivel-backend` na lista e clique em **Import**.
   (Se ele não aparecer, clique em **Adjust GitHub App Permissions** e
   autorize o acesso ao repositório.)
5. Não precisa mudar nada nas configurações: **Framework Preset** pode ficar
   "Other", sem comando de build. Clique em **Deploy**.
6. Espere terminar (menos de 1 minuto). Vai aparecer um endereço parecido com:
   `https://wynncrivel-backend-xxxx.vercel.app`

### 3. Testar se funcionou

Abra no navegador, trocando pelo seu endereço:

- `https://SEU-ENDERECO.vercel.app/health`
  → deve mostrar `{"ok":true,...}`
- `https://SEU-ENDERECO.vercel.app/player/yNickzinn`
  → deve mostrar o JSON do Nick, com o Assassin nível 36.

Se o segundo mostrar erro 403 com uma mensagem da API, me manda o print —
o texto do erro diz o motivo.

### 4. (Opcional) Colocar um token fixo no servidor

Só se quiserem que a sincronização funcione mesmo sem colar token no app:

1. Gere um token no painel da sua conta Wynncraft (de preferência em
   **Public Mode**).
2. Na Vercel, abra o projeto → **Settings → Environment Variables**.
3. Adicione: nome `WYNN_API_TOKEN`, valor = o token. Marque **Production**
   (e Preview, se quiser) e clique em **Save**.
4. Vá em **Deployments**, abra o menu `...` do deploy mais recente e clique
   em **Redeploy** para a variável entrar em vigor.

O token fica guardado só na Vercel. Não cole em código, não mande no chat.

Se não fizer esse passo, tudo bem: o campo "Token da API" do próprio
Wynncrível continua valendo — o backend repassa o token que o app mandar.

### 5. Ligar no app

Copie a URL base do backend (ex.: `https://wynncrivel-backend-xxxx.vercel.app`,
sem nada depois) e cole no campo de backend do Wynncrível quando ele pedir —
ou manda a URL aqui no chat que a gente liga no app pra você. A URL não é
segredo; pode mandar sem medo.

## Variáveis de ambiente

| Nome | Obrigatória? | Para quê |
|---|---|---|
| `WYNN_API_TOKEN` | Não | Token oficial usado quando o app não manda um. |
| `ALLOWED_ORIGINS` | Não | Origens do CORS separadas por vírgula. Padrão: `https://muse.ai,https://*.muse.ai`. Se o app passar a rodar em outro endereço, adicione aqui. |

## Testar localmente (opcional)

Com Node.js 20+ instalado:

```bash
cd wynncrivel-backend
npm start
# em outro terminal:
curl http://localhost:3000/health
curl http://localhost:3000/player/yNickzinn
```

## Estrutura

```
api/health.mjs          função da Vercel para /health
api/player/[id].mjs     função da Vercel para /player/:id
lib/proxy.mjs           a lógica toda (CORS, cache, limite, token, timeout)
server.mjs              servidor local para testar sem a Vercel
vercel.json             rotas /health e /player/:id apontando pras funções
```

# NekoFlow Worker Console

Console administrativo e automações do worker do NekoFlow. Este repositório fica separado do repositório principal do **NekoFlow Streaming**: o streaming é a aplicação que recebe/publica as releases para o usuário final, enquanto este projeto cuida da operação de worker, fila, ingestão no SeekStreaming, sincronização, parsing, revisão e envio de webhooks para o NekoFlow.

## O que este projeto faz

- Exibe um painel web para acompanhar o estado do worker.
- Gerencia fontes RSS de releases.
- Lê feeds RSS e coloca releases novas em `release_queue`.
- Envia magnets/links para o SeekStreaming via ingestão remota.
- Sincroniza vídeos existentes no SeekStreaming para o banco.
- Faz parsing de nomes de arquivos/releases e tenta casar metadados com AniList.
- Permite revisar, aprovar e publicar releases.
- Publica releases aprovadas no NekoFlow Streaming via webhook HTTP.
- Registra logs de webhook e status de processamento.

## Arquitetura

O projeto tem duas partes principais:

- `src/`: console web em React, TanStack Router/Start e Vite.
- `supabase/`: migrations e Edge Functions antigas/auxiliares do worker.

O console não fala diretamente com o Supabase. Ele chama a API administrativa do NekoFlow definida por `VITE_NEKOFLOW_API_URL`.

Fluxo esperado:

1. O usuário entra no console em `/auth`.
2. O console autentica em `POST /api/v1/auth/login` na API do NekoFlow.
3. As telas administrativas chamam endpoints em `/api/v1/admin/worker/*`.
4. O backend do NekoFlow executa ou orquestra as rotinas de worker.
5. Quando uma release é publicada, o worker envia um evento `release.publish` para o NekoFlow Streaming.

## Integração com o NekoFlow Streaming

Este repositório é o lado worker/admin. O NekoFlow Streaming é o consumidor final das releases publicadas.

A integração acontece por HTTP:

- O console aponta para a API do NekoFlow via `VITE_NEKOFLOW_API_URL`.
- A rotina de publicação usa `NEKOFLOW_WEBHOOK_URL` para enviar releases aprovadas.
- Se `NEKOFLOW_WEBHOOK_SECRET` estiver configurado, a Edge Function `publish-release` assina o corpo com HMAC SHA-256 e envia o header `X-Nekoflow-Signature`.

Payload publicado:

```json
{
  "event": "release.publish",
  "release_queue_id": "uuid",
  "source": "rss",
  "seek_video_id": "seek-video-id",
  "title": "Nome do anime",
  "season": 1,
  "episode": 1,
  "anilist_id": 123,
  "matched_anime_id": "id-interno",
  "match_confidence": 0.95,
  "thumbnail_url": "https://...",
  "duration_seconds": 1440,
  "anilist": {},
  "sent_at": "2026-04-29T00:00:00.000Z"
}
```

O lado streaming deve tratar esse evento como a entrada oficial de uma release aprovada pelo worker.

## Fluxo de processamento

### 1. Fontes RSS

As fontes ficam em `rss_sources`. Cada fonte pode ter:

- `url`: feed RSS.
- `release_group_filter`: filtro opcional por grupo.
- `quality_filter`: filtro opcional por qualidade, como `1080p`.
- `enabled`: ativa ou desativa a coleta.

A função `rss-poll` busca feeds habilitados, deduplica usando `seen_releases` e cria itens em `release_queue` com `status = pending`.

### 2. Ingestão no SeekStreaming

A função `seek-ingest` pega itens pendentes da `release_queue` com `source_url`, envia para:

```text
https://seekstreaming.com/api/v1/video/advance-upload
```

Ela salva o task id retornado em `seek_upload_task_id` e muda o status para `ingesting`.

### 3. Sincronização com o SeekStreaming

A função `seek-sync` pagina:

```text
https://seekstreaming.com/api/v1/video/manage
```

Ela faz upsert em `seek_videos` e tenta casar vídeos novos com itens da fila:

- primeiro por `seek_upload_task_id`;
- depois por similaridade com o nome do arquivo.

Quando encontra o vídeo correspondente, atualiza a fila para `matched`.

### 4. Parsing e AniList

A função `parse-and-match` tenta extrair título, temporada e episódio do nome do arquivo/release. Depois consulta a API GraphQL do AniList e guarda cache em `anilist_cache`.

Estados comuns:

- `matched`: item reconhecido e pronto para revisão/aprovação.
- `needs_review`: parsing ou match com baixa confiança.
- `anilist_unavailable`: AniList indisponível ou bloqueado temporariamente.
- `error`: falha operacional.

### 5. Aprovação e publicação

Depois de revisada, uma release pode ser aprovada e publicada. A publicação chama o webhook do NekoFlow Streaming e registra tentativas em `webhook_log`.

Estados finais importantes:

- `approved`: aprovado para publicação.
- `published`: publicado com sucesso.
- `publish_failed`: falha ao publicar no webhook.

## Telas do console

- `/`: dashboard com métricas gerais e teste de conexão com Seek.
- `/auth`: login.
- `/sync`: sincronização e listagem de vídeos do SeekStreaming.
- `/import`: importação manual de vídeos do Seek para a fila.
- `/queue`: fila de releases, parsing, aprovação e publicação.
- `/sources`: CRUD de fontes RSS e execução manual de polling.
- `/logs`: logs de webhooks.
- `/settings`: configuração local e teste de API.
- `/catalog` e `/organize`: telas legadas/placeholder relacionadas a funções Supabase antigas.

## Variáveis de ambiente

### Frontend

Crie um `.env` baseado em `.env.example`:

```env
VITE_NEKOFLOW_API_URL=http://localhost:8080
```

Use a URL da API do NekoFlow Streaming/Backend que expõe os endpoints administrativos do worker.

### Supabase Edge Functions

As funções em `supabase/functions` esperam:

```env
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
SEEKSTREAMING_TOKEN=
NEKOFLOW_WEBHOOK_URL=
NEKOFLOW_WEBHOOK_SECRET=
```

Observações:

- `SEEKSTREAMING_TOKEN` é usado para chamadas autenticadas no SeekStreaming.
- `NEKOFLOW_WEBHOOK_URL` é o endpoint do NekoFlow Streaming que recebe releases publicadas.
- `NEKOFLOW_WEBHOOK_SECRET` é opcional, mas recomendado para validar origem e integridade do payload.
- `SUPABASE_SERVICE_ROLE_KEY` nunca deve ir para o frontend.

## Banco de dados

As migrations ficam em `supabase/migrations`.

Tabelas centrais:

- `app_config`: configurações gerais do worker.
- `rss_sources`: fontes RSS.
- `seen_releases`: deduplicação de releases já vistas.
- `release_queue`: fila principal de processamento.
- `seek_videos`: espelho dos vídeos encontrados no SeekStreaming.
- `anilist_cache`: cache de resultados AniList.
- `webhook_log`: histórico de publicação no NekoFlow Streaming.
- `seek_folders`, `anime_aliases`, `organize_log`: apoio a organização de pastas/legado.

## Como rodar localmente

Instale dependências:

```bash
npm install
```

Configure o `.env`:

```bash
cp .env.example .env
```

Rode o console:

```bash
npm run dev
```

Ou use a porta local fixa já prevista no `package.json`:

```bash
npm run dev:local
```

Build de produção:

```bash
npm run build
```

Lint:

```bash
npm run lint
```

## Deploy

O projeto está configurado para Vite/TanStack e Cloudflare via:

- `vite.config.ts`
- `wrangler.jsonc`
- `@cloudflare/vite-plugin`

Antes de publicar, confirme:

1. `VITE_NEKOFLOW_API_URL` aponta para a API correta.
2. O backend do NekoFlow aceita CORS/origem do console.
3. As rotas `/api/v1/admin/worker/*` estão protegidas por autenticação.
4. Tokens e secrets estão configurados fora do repositório.

## Contrato de API usado pelo console

O arquivo `src/lib/worker-api.ts` concentra as chamadas.

Endpoints esperados:

```text
POST /api/v1/auth/login
GET  /api/v1/auth/me
POST /api/v1/auth/logout

GET  /api/v1/admin/worker/dashboard
POST /api/v1/admin/worker/seek/ping
POST /api/v1/admin/worker/seek/sync
GET  /api/v1/admin/worker/seek/videos

GET  /api/v1/admin/worker/import/options
POST /api/v1/admin/worker/import

GET  /api/v1/admin/worker/queue
POST /api/v1/admin/worker/queue/parse
POST /api/v1/admin/worker/queue/{id}/approve
POST /api/v1/admin/worker/queue/{id}/publish
POST /api/v1/admin/worker/queue/publish

GET  /api/v1/admin/worker/logs

GET    /api/v1/admin/worker/sources
POST   /api/v1/admin/worker/sources
PUT    /api/v1/admin/worker/sources/{id}
DELETE /api/v1/admin/worker/sources/{id}
POST   /api/v1/admin/worker/sources/poll
```

## Cuidados importantes

- Não commitar `.env`, tokens do SeekStreaming, service role do Supabase ou secrets de webhook.
- Não commitar `node_modules`, `dist`, `.wrangler` ou logs locais.
- A chave `SUPABASE_SERVICE_ROLE_KEY` só pode ser usada em ambiente servidor/Edge Function.
- A publicação deve ser idempotente no NekoFlow Streaming, porque retries podem repetir chamadas.
- `publish-release` faz até 3 tentativas e registra cada tentativa em `webhook_log`.
- Se `NEKOFLOW_WEBHOOK_URL` não estiver configurada, a função antiga usa fallback para `httpbin.org/post`; isso é útil apenas em desenvolvimento.
- AniList pode retornar bloqueio/indisponibilidade temporária. Nesses casos, reprocessar depois.
- O SeekStreaming pode demorar para transformar um task de ingestão em vídeo listado; rode `seek-sync` depois de `seek-ingest`.

## Estrutura de pastas

```text
src/
  components/       Componentes de UI e layout do worker
  hooks/            Hooks de autenticação e utilitários
  lib/              Cliente da API do worker
  pages/            Telas principais
  routes/           Rotas TanStack
supabase/
  functions/        Edge Functions de coleta, ingestão, sync e publicação
  migrations/       Schema SQL do worker
```

## Histórico de contexto

Este repositório existe para isolar o worker/admin do NekoFlow. O repositório do NekoFlow Streaming deve continuar responsável pela aplicação principal e pelo consumo do webhook de publicação. Ao retomar o projeto no futuro, comece verificando:

1. Qual URL está em `VITE_NEKOFLOW_API_URL`.
2. Se os endpoints `/api/v1/admin/worker/*` ainda batem com `src/lib/worker-api.ts`.
3. Se o webhook do streaming ainda aceita o payload `release.publish`.
4. Se as migrations do Supabase ainda representam o schema usado em produção.
5. Se as Edge Functions em `supabase/functions` continuam ativas ou foram migradas para o backend principal.

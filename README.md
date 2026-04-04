# rpa-download-xml-nfse-nacional

RPA (Node.js + Playwright + Fastify) para download de XML no Emissor Nacional de NFSe.

## Modos de execução

| Modo | Rota | Comportamento |
|------|------|----------------|
| **Síncrono** | `POST /api/v1/contribuinte/execucao` | Mantém a conexão HTTP até o Playwright terminar (timeout `NFSE_API_HANDLER_TIMEOUT_MS`). |
| **Assíncrono** | `POST /api/v1/contribuinte/execucoes` | Responde **202** com `jobId`; o worker executa em processo separado. Consulta: `GET /api/v1/contribuinte/execucoes/:jobId`. Opcional: `webhookUrl` + `webhookSecret` no corpo para POST ao finalizar (assinatura `x-nfse-signature: sha256=<hex>`). Cancelar fila: `POST /api/v1/contribuinte/execucoes/:jobId/cancel` (somente enquanto `queued`). |

No modo assíncrono, **apenas o `jobId` vai para o Redis** (BullMQ). Credenciais e período ficam **cifrados no PostgreSQL** (`NFSE_JOB_ENCRYPTION_KEY`) até o worker rodar; após conclusão o payload e segredos de webhook são apagados no registro.

## Docker (Linux sem interface gráfica)

Requisitos: Docker e Docker Compose v2.

1. Copie as variáveis de ambiente: `cp .env.example .env` e edite (portal, storage, **`DATABASE_URL`**, **`REDIS_URL`**, **`NFSE_JOB_ENCRYPTION_KEY`**, etc.).
2. Crie as pastas persistidas no host (se ainda não existirem):

   ```bash
   mkdir -p downloads logs artifacts data
   ```

3. Suba **PostgreSQL** e os serviços da aplicação:

   ```bash
   docker compose up -d --build
   ```

   Serviços:

   | Serviço | Descrição |
   |---------|-----------|
   | `postgres` | Banco para jobs (`nfse_jobs`). Porta publicada no host: **5433** → 5432 no container. |
   | `nfse-rpa` | API HTTP (`CMD node dist/server.js`). |
   | `nfse-rpa-worker` | Consumidor BullMQ (`CMD node dist/worker.js`). |

   O Redis **não** está no Compose: use instância gerenciada ou local e configure `REDIS_URL` (ou `BULLMQ_REDIS_*`) no `.env`. Se o Redis for compartilhado com outros serviços BullMQ, defina `BULLMQ_PREFIX` (mesmo valor na API e no worker) para isolar as chaves; mudar esse valor depois não move jobs já enfileirados nas chaves antigas.

4. A API usa a **rede do host** (`network_mode: host`) nos serviços `nfse-rpa` e `nfse-rpa-worker`: o processo escuta diretamente na máquina. Defina `PORT` e `HOST` no `.env`. Exemplo: `POST http://127.0.0.1:3000/api/v1/contribuinte/execucoes`.

   **Nota:** `network_mode: host` funciona como esperado em **Linux**. No Docker Desktop (macOS/Windows) o comportamento é limitado; prefira Linux em servidor sem GUI.

   Com `network_mode: host`, o hostname `postgres` **não** resolve dentro do container: o Compose define `DATABASE_URL` com `127.0.0.1` e a porta publicada (**5433**).

### Migrações do banco

Na subida, API e worker executam migrações Prisma automaticamente (`prisma migrate deploy` via `runMigrations()`). Para rodar só migrações:

```bash
DATABASE_URL=postgresql://nfse:nfse@127.0.0.1:5433/nfse_rpa npm run db:migrate
```

Para criar novas migrações em desenvolvimento: `npm run db:migrate:dev`.

Se o banco já tinha a tabela `nfse_jobs` criada por outra ferramenta (ex.: Drizzle) com `status` em `text`, alinhe o schema ou recrie o banco antes de aplicar a migração Prisma inicial (ela usa o enum `JobStatus`).

### Desenvolvimento local (sem Docker)

```bash
npm install
npm run playwright:install
# Postgres e Redis acessíveis; defina DATABASE_URL, REDIS_URL, NFSE_JOB_ENCRYPTION_KEY no .env
npm run db:migrate
npm run dev
npm run dev:worker   # outro terminal
```

### Volumes

O `docker-compose.yml` monta no host:

| Caminho no host | No container | Uso |
|-----------------|--------------|-----|
| `./downloads` | `/app/downloads` | XMLs (modo `NFSE_STORAGE_BACKEND=local`) |
| `./logs` | `/app/logs` | Logs por execução |
| `./artifacts` | `/app/artifacts` | Screenshots e artefatos |
| `./data` | `/app/data` | Dados locais, se usados |

Se o utilizador no host não for o mesmo UID/GID que o processo dentro da imagem, podem surgir erros de permissão ao escrever nessas pastas; nesse caso ajuste dono das pastas ou permissões.

### Segurança e operações

- **API:** `NFSE_API_KEYS` (lista separada por vírgula) e `Authorization: Bearer <chave>`. Com `NFSE_API_KEY_REQUIRED=true`, a autenticação é obrigatória (e exige chaves configuradas).
- **Correlação:** envie `X-Correlation-Id` (também usado como `reqId` no Fastify quando presente). Jobs aceitam `X-Idempotency-Key` ou `idempotencyKey` no corpo.
- **Retenção:** `NFSE_JOB_RETENTION_DAYS` > 0 remove periodicamente jobs finalizados antigos do PostgreSQL (worker).
- **Fila:** `NFSE_WORKER_CONCURRENCY`, `NFSE_JOB_TIMEOUT_MS`, `NFSE_JOB_MAX_ATTEMPTS` (retries só para **throws**). `FlowResult` com `ok: false` grava **`failed`** com `errorCode=FLOW_ERROR` e `result` parcial (sem retry).
- **Running órfão:** o worker marca periodicamente jobs `running` muito antigos como **`failed`** (`STALE_RUNNING`); ajuste `NFSE_STALE_RUNNING_MS` ou `NFSE_STALE_RUNNING_MARGIN_MS` (ver `.env.example`).

### Proxy / URL pública

Se o serviço estiver atrás de reverse proxy, defina `OPENAPI_SERVER_URL` no `.env` com a URL externa (ex.: `https://nfse-rpa.exemplo.com`) para o OpenAPI refletir o endpoint correto.

### CLI dentro do container

A CLI só usa navegador headless com a flag `--headless`:

```bash
docker compose run --rm nfse-rpa node dist/cli.js --headless
```

(Em desenvolvimento local sem Docker, o equivalente é `npm run cli -- --headless`.)

### Imagem base Playwright

O `Dockerfile` usa `mcr.microsoft.com/playwright` com a mesma versão major/minor/patch do pacote `playwright` no `package-lock.json`. Ao atualizar o Playwright no projeto, atualize também a tag `FROM` no `Dockerfile`.

### Smoke build

```bash
docker compose build
docker compose run --rm nfse-rpa node -e "console.log('ok')"
```

### OpenAPI / Scalar

Com `NODE_ENV=development`, a documentação interativa fica em `/docs`. O fluxo assíncrono (202, polling, webhook) está descrito no texto principal do OpenAPI.

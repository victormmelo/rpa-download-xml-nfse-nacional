# rpa-download-xml-nfse-nacional

RPA (Node.js + Playwright + Fastify) para download de XML no Emissor Nacional de NFSe.

## Docker (Linux sem interface gráfica)

Requisitos: Docker e Docker Compose v2.

1. Copie as variáveis de ambiente: `cp .env.example .env` e edite (credenciais, URLs, períodos, etc.).
2. Crie as pastas persistidas no host (se ainda não existirem):

   ```bash
   mkdir -p downloads logs artifacts data
   ```

3. Suba o serviço:

   ```bash
   docker compose up -d --build
   ```

4. A API usa a **rede do host** (`network_mode: host`): o processo escuta diretamente na máquina (sem mapeamento `ports:`). Defina `PORT` e `HOST` no `.env` como faria no host (padrões da app: `3000` e `0.0.0.0`). Exemplo: `POST http://127.0.0.1:3000/api/v1/contribuinte/execucao`.

   **Nota:** `network_mode: host` funciona como esperado em **Linux**. No Docker Desktop (macOS/Windows) o comportamento é limitado; prefira Linux em servidor sem GUI.

### Volumes

O `docker-compose.yml` monta no host:

| Caminho no host | No container | Uso |
|-----------------|--------------|-----|
| `./downloads` | `/app/downloads` | XMLs (modo `NFSE_STORAGE_BACKEND=local`) |
| `./logs` | `/app/logs` | Logs por execução |
| `./artifacts` | `/app/artifacts` | Screenshots e artefatos |
| `./data` | `/app/data` | Dados locais, se usados |

Se o utilizador no host não for o mesmo UID/GID que o processo dentro da imagem, podem surgir erros de permissão ao escrever nessas pastas; nesse caso ajuste dono das pastas ou permissões.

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

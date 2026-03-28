# RPA NFSe Nacional — Arquitetura, regras e processo de construção

## 1. Objetivo

Automatizar, com **Node.js** e automação de navegador (**Playwright** ou **Puppeteer**), o acesso ao portal da NFSe, login, navegação até **notas emitidas** e em seguida **notas recebidas** (entradas), filtro por **período**, tratamento de **lista vazia**, **paginação** e **download dos XMLs**, salvando arquivos em pasta definida e **progresso/buscas em JSON**, com **logs em arquivo** e evolução **testada e documentada** até um padrão próximo ao comercial.

---

## 2. Escolha técnica: Playwright vs Puppeteer (recomendação)

| Critério | Playwright | Puppeteer |
|----------|------------|-----------|
| Multi-navegador, downloads, esperas | Forte | Bom (Chrome/Chromium) |
| Manutenção e cenários RPA | Frequentemente preferido em projetos novos | Comum em legado |

**Recomendação inicial:** **Playwright** para downloads, timeouts, tracing e múltiplos contextos; revisar se o portal exigir extensão ou algo muito específico do Chrome puro.

*Decisão registrada em:* **2026-03-28** — *motivo:* **Playwright** adotado no bootstrap do repositório (API de download, timeouts, tracing, Chromium via `npm run playwright:install`); revisar se o portal exigir apenas Chrome puro ou extensão.

---

## 3. Princípios do projeto

1. **Incremental:** cada etapa entrega valor mensurável (ex.: só login, só listagem, só um XML).
2. **Sem retrocesso descontrolado:** mudanças versionadas (Git); testes manuais/automáticos registrados antes de refatorar fluxos que já funcionam.
3. **Segurança:** credenciais só em variáveis de ambiente ou secret manager; nunca em código ou JSON de progresso versionado.
4. **Rastreabilidade:** todo run gera log em arquivo + entrada/atualização no JSON de buscas.
5. **Resiliência:** seletores frágeis documentados; preferir `data-testid` se existir; fallback e timeouts explícitos.
6. **Reexecução segura:** o RPA deve poder ser executado novamente para o mesmo período sem duplicar download nem corromper estado.
7. **Observabilidade prática:** falha precisa ser investigável por log, screenshot, `searchId`, página e etapa.

---

## 4. Arquitetura lógica (camadas)

```
┌─────────────────────────────────────────────────────────┐
│  CLI / agendador (opcional)                              │
└────────────────────────┬────────────────────────────────┘
                         │
┌────────────────────────▼────────────────────────────────┐
│  Orquestrador (fluxo: login → filtro → lista → downloads)│
└────────┬───────────────┬───────────────┬──────────────────┘
         │               │               │
    ┌────▼────┐    ┌─────▼─────┐   ┌─────▼──────┐
    │ Browser │    │ Portal    │   │ Estado    │
    │ (PW/PPT)│    │ (páginas) │   │ + JSON    │
    └─────────┘    └───────────┘   └───────────┘
         │
    ┌────▼────────────────────────┐
    │ Logger (arquivo + níveis)   │
    └─────────────────────────────┘
```

**Módulos sugeridos (nomes ilustrativos):**

- `config` — URLs, timeouts, pastas de saída, caminho dos JSONs.
- `browser` — launch, contexto, download path.
- `steps/` — um arquivo por macro-etapa: `login`, `notas-emitidas`, `filtro-periodo`, `listagem`, `download-xml`, `paginacao`.
- `state` — leitura/escrita do JSON de progresso e do registro de buscas.
- `logger` — escrita em arquivo rotativo ou por execução (`logs/run-YYYY-MM-DD-HHmmss.log`).
- `orchestrator` — encadeia steps e trata erros recuperáveis vs fatais.

### 4.1 Responsabilidades por camada

- `browser`: inicializar navegador/contexto, downloads, screenshots e tracing.
- `portal`: encapsular seletores e ações da UI; evitar regra de negócio espalhada em scripts soltos.
- `steps`: representar unidades de fluxo com entrada, saída e erro esperado bem definidos.
- `state`: persistir progresso com escrita atômica, leitura consistente e validação mínima de schema.
- `orchestrator`: decidir retry, retomada, encerramento e status final da execução.
- `logger`: correlacionar toda mensagem com `runId`/`searchId`, etapa e severidade.

---

## 5. Fluxo do RPA (passo a passo — documentação viva)

Cada item abaixo deve ter, no repositório ou wiki: **seletores usados**, **screenshot em falha (opcional)**, **pré-condições** e **pós-condições**.

| # | Etapa | Descrição | Status | Último teste | Observações |
|---|--------|-----------|--------|--------------|-------------|
| 1 | Abrir portal | URL base, aceite de cookies se houver | Código (spike) | 2026-03-28 | URL padrão documentada: `https://www.nfse.gov.br/EmissorNacional/Login`. `src/steps/portal.ts` → `page.goto(NFSE_PORTAL_URL, waitUntil: domcontentloaded)`. Cookies/banner ainda não automatizado. |
| 2 | Login | Usuário/senha ou certificado (definir) | Código (spike) | 2026-03-28 | `src/steps/login.ts` + `src/steps/locator.ts` (CSS ou XPath). Defaults: `#Inscricao` (CPF/CNPJ), `#Senha`, botão `xpath=/html/body/section/div/div/div[2]/div[2]/div[1]/div/form/div[3]/button`. Env: `NFSE_USER`, `NFSE_PASSWORD`, `NFSE_LOGIN_*`. Certificado GOV.BR/A1/A3 e MFA fora deste fluxo. |
| 3 | Navegar até “Notas emitidas” | Menu / URL direta | Código (spike) | 2026-03-28 | `src/steps/emitidas.ts` → `goToNotasListagem`; URL padrão `NFSE_NOTAS_EMITIDAS_URL` = `/EmissorNacional/Notas/Emitidas`. |
| 3b | Navegar até “Notas recebidas” | Após emitidas, mesma sessão | Código (spike) | 2026-03-28 | `goToNotasListagem` com `NFSE_NOTAS_RECEBIDAS_URL` (`/EmissorNacional/Notas/Recebidas`). Desligar com `NFSE_RUN_RECEBIDAS=false`. Seletores/datas podem divergir via prefixo `NFSE_RECEBIDAS_*` (fallback = emitidas). |
| 4 | Aplicar filtro de período | Data início/fim no formato exigido pelo portal | Código (spike) | 2026-03-28 | `aplicarFiltroPeriodoEmitidas`: `#datainicio`, `#datafim`, botão `xpath=//*[@id="searchbar"]/form/div[2]/div[2]/div[2]/button`. Valores: `NFSE_EMITIDAS_DATA_INICIO` / `NFSE_EMITIDAS_DATA_FIM` (ex.: `01/06/2025`). |
| 5 | Pesquisar / listar | Disparar busca e aguardar resultado | Código (spike) | 2026-03-28 | Mesmo passo que (4) dispara o filtro; `listarLinhasTabelaEmitidas` lê `NFSE_EMITIDAS_ROW_SELECTOR`. **Padrão atual:** `tr[data-chave]` — a tabela de resultados não fica sob `#searchbar` (só o bloco de pesquisa). Log das linhas (até 30) + screenshot final. |
| 6 | Lista vazia | Detectar mensagem “sem notas” / tabela vazia | Código (spike) | 2026-03-28 | `span.sem-registros` (“Nenhum registro encontrado”); env `NFSE_EMITIDAS_SEM_REGISTROS_SELECTOR` (alternativa XPath `/html/body/div[1]/span`). `listarLinhasTabelaEmitidas` aguarda essa mensagem ou linhas da tabela antes de ler a grade. |
| 7 | Paginação | Ir para próxima página até não haver mais | Código (spike) | 2026-03-28 | `src/steps/paginacao-emitidas.ts`: `ul.pagination` só existe com várias páginas; “Próxima” via `NFSE_EMITIDAS_PAGINATION_NEXT` (`li:not(.disabled) a[data-original-title="Próxima"]`). Clique + fallback `goto` no `href`; anti-loop (URL + `li.active`); `NFSE_MAX_PAGES` (default 500); opcional `NFSE_PAGINATION_DELAY_MS`. |
| 8 | Download XML | Por linha ou lote, conforme UI | Código (spike) | 2026-03-28 | `download-xml-emitidas.ts` por página: GET + fallbacks de clique/menu. Orquestrador repete listagem + download em **cada página** até não haver “Próxima”. |
| 9 | Persistência | Mover/renomear arquivo para pasta final | Código (spike) | 2026-03-28 | Arquivos `{id}.xml` com subpasta por fase: `downloads/<runId>/emitidas` e `downloads/<runId>/recebidas` quando `NFSE_DOWNLOAD_SUBDIR=runId`; com `period`, `downloads/<periodo>/emitidas|recebidas`; com `none`, `downloads/emitidas|recebidas`. Idempotência: se `{id}.xml` existe e passa validação mínima, pula download (`NFSE_XML_IF_EXISTS`). |
| 10 | Atualizar JSON | Marcar nota baixada, erro, pendente | ☐ | | |

*Atualizar a coluna “Status” e “Último teste” a cada ciclo.*

### 5.1 Critério de pronto por etapa

Uma etapa só deve ser considerada “pronta” quando cumprir todos os itens abaixo:

- Executa com sucesso sem intervenção manual no ambiente alvo previsto.
- Possui seletores documentados e pelo menos um fallback quando fizer sentido.
- Registra log suficiente para identificar início, sucesso, falha e tentativas.
- Em caso de falha, produz evidência útil: mensagem clara e screenshot quando aplicável.
- Foi reexecutada pelo menos uma vez sem comportamento inconsistente.

---

## 6. JSON — registro de buscas e progresso

Dois arquivos ou um único com seções (equipe escolhe); abaixo modelo **único** com seções.

**Arquivo sugerido:** `data/runs.json` ou `data/state.json` (fora do Git se contiver dados sensíveis — usar `.gitignore`).

### 6.1 Esquema conceitual

- **`searches`**: cada execução de busca por período (ou por lote de filtros).
- **`notes`**: cada nota identificada na listagem.
- **Chave canônica da nota (`noteKey`)**: preferir `accessKey`; se não existir, usar `invoiceNumber`; se não existir, usar composição estável `portal + competência + portalNoteId`.
- **Estados por nota:** `pending` | `downloaded` | `failed` | `skipped`.
- **Estados da busca:** `queued` | `in_progress` | `completed` | `completed_empty` | `failed` | `partial`.

### 6.2 Exemplo (anonimizado)

```json
{
  "version": 1,
  "lastUpdated": "2026-03-28T12:00:00.000Z",
  "searches": [
    {
      "id": "search-2026-03-001",
      "period": { "start": "2026-03-01", "end": "2026-03-31" },
      "startedAt": "2026-03-28T11:00:00.000Z",
      "finishedAt": null,
      "status": "in_progress",
      "runId": "run-2026-03-28-001",
      "totalListed": 0,
      "notesFound": 0,
      "pagesProcessed": 0,
      "emptyPeriod": false,
      "error": null
    }
  ],
  "notes": [
    {
      "searchId": "search-2026-03-001",
      "noteKey": "portal:2026-03:string-do-portal",
      "portalNoteId": "string-do-portal",
      "invoiceNumber": null,
      "accessKey": null,
      "downloadStatus": "pending",
      "localPath": null,
      "lastError": null,
      "attemptCount": 0,
      "updatedAt": "2026-03-28T11:05:00.000Z"
    }
  ]
}
```

**Regras:**

- Atualizar o JSON **após** cada página processada e **após** cada download bem-sucedido (idempotência: não baixar de novo se `downloadStatus === "downloaded"` e arquivo existir).
- `emptyPeriod: true` quando a UI indicar zero notas no período — encerrar busca sem erro.
- Escrever em arquivo temporário e renomear ao final da persistência para reduzir risco de corrupção.
- Validar schema mínimo ao carregar; se inválido, abortar com erro explícito e preservar o arquivo original.
- Não executar duas rotinas gravando no mesmo estado sem estratégia de lock.

### 6.3 Regras de retomada e reprocessamento

- Se a execução cair no meio, a próxima execução deve retomar notas `pending` e `failed` elegíveis para retry.
- `downloaded` só deve ser mantido se o arquivo existir e passar nas validações mínimas definidas.
- `failed` deve registrar `lastError`, `updatedAt` e `attemptCount`.
- Após exceder o máximo de tentativas configurado, a nota permanece `failed` e a busca pode terminar como `partial`.
- Uma busca com `completed_empty` ou `completed` não deve ser reprocessada automaticamente sem ação explícita.

---

## 7. Logs em arquivo

- **Um arquivo por execução** ou **log diário** com rotação.
- Níveis: `debug`, `info`, `warn`, `error`.
- Sempre registrar: início/fim, período, `runId`, `searchId`, quantidade de notas por página, número da página, cada download (nome arquivo / caminho), tentativas e erros com stack resumida.
- **Não** logar senhas nem cookies completos.

**Exemplo de linhas:**

```
[2026-03-28 11:00:01] INFO  Run started searchId=search-2026-03-001 period=2026-03-01..2026-03-31
[2026-03-28 11:00:45] INFO  Login OK
[2026-03-28 11:01:10] INFO  Page 1 rows=20
[2026-03-28 11:01:12] WARN  Retry click download row 3 (1/3)
```

### 7.1 Evidências de falha

- Screenshot por falha relevante em `artifacts/screenshots/`.
- Opcional: trace/playwright zipado para cenários intermitentes difíceis.
- Nomear evidências com `runId`, etapa e timestamp para correlação rápida.

---

## 8. Testes e registro de erros (construtivo)

### 8.1 Tipos de teste

1. **Manuais guiados:** checklist alinhado à tabela da seção 5 (marcar data e ambiente: homolog/prod).
2. **Testes automatizados (quando possível):** fluxos estáveis com portal mockado ou HTML fixo **só** se houver HTML estável; na prática, muito do NFSe será **smoke** em ambiente controlado.
3. **Teste de retomada:** interromper uma execução no meio e validar se o estado é retomado corretamente.
4. **Teste de idempotência:** repetir a mesma busca e comprovar que não duplica arquivos nem regrede estado.
5. **Teste de instabilidade:** simular timeout, seletor ausente ou download inválido e confirmar tratamento esperado.

### 8.2 Registro de falhas

Usar o arquivo dedicado: [`TESTES-E-ERROS.md`](./TESTES-E-ERROS.md).

Objetivo: **não repetir** o mesmo erro; cada linha fecha um ciclo de aprendizado.

---

## 9. Tratamento de casos especiais

- **Período sem notas:** encerrar com `emptyPeriod: true`, log `INFO`, exit code 0.
- **Paginação:** loop com condição de parada explícita (botão desabilitado, ausência de “próxima”, ou mesma página repetida — com proteção contra loop infinito e máximo de páginas configurável).
- **Download:** usar API de download do Playwright/Puppeteer; validar extensão `.xml` e tamanho mínimo; opcional: validação XML bem-formado.
- **Rate limiting / instabilidade:** backoff, número máximo de tentativas, pausa entre páginas.
- **Sessão expirada:** detectar redirecionamento/login inesperado, registrar no log e decidir entre reautenticar ou falhar explicitamente.
- **Certificado / autenticação forte:** registrar desde cedo se o portal exige A1, A3, extensão, MFA, CAPTCHA ou intervenção humana.
- **Tabela inconsistente:** se a paginação repetir conteúdo ou totalizadores divergirem, interromper com status `partial` para evitar duplicidade silenciosa.

---

## 10. Caminhos de pastas (sugestão)

- `downloads/` — destino final dos XMLs (subpastas por `searchId` ou `YYYY-MM`).
- `logs/` — logs de execução.
- `data/` — JSON de estado (e `.gitignore` se necessário).
- `artifacts/` — screenshots, traces e demais evidências temporárias de execução.

---

## 11. Caminho até padrão “comercial”

Checklist evolutivo (marcar ao longo do tempo):

- [ ] Credenciais e config só por env
- [ ] Idempotência (reexecutar sem duplicar arquivos)
- [ ] JSON de estado consistente e versionado (`version` no schema)
- [ ] Logs estruturados ou parseáveis
- [ ] Tratamento de erro com exit codes
- [ ] Documentação de seletores e do fluxo atualizada
- [ ] Retomada após falha validada em teste real
- [ ] Política de retry e lock de execução definida
- [ ] (Opcional) Docker + headless estável em servidor Linux

---

## 12. Próximos passos acordados

**Atualização 2026-03-28 (bootstrap):** spike portal + login + screenshot e **logger em arquivo** implementados (`npm run dev`, `.env` a partir de `.env.example`). **JSON de estado** ainda em stub (`src/state`). Próximo foco: validar seletores no portal real e evoluir para notas emitidas.

1. Definir URL exata do portal e método de login (senha vs certificado).
2. Primeiro spike: só abrir portal + login + screenshot (validar ambiente).
3. Preencher tabela da seção 5 com seletores reais após inspeção.
4. Implementar JSON mínimo (`searches` + `notes`) e logger em arquivo.
5. Iterar: listagem → vazio → paginação → download.
6. Definir chave canônica da nota e política de retry/retomada.
7. Criar primeiro ciclo real de testes no `TESTES-E-ERROS.md` com evidências.

---

*Documento vivo — última revisão: 2026-03-28 — atualizar data a cada revisão relevante.*

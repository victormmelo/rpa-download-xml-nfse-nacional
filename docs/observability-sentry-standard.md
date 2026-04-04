# Padrão de Observabilidade com Sentry

## 1. Objetivo

Este documento define o padrão oficial de **tracing**, **logs**, **metrics** e captura de erros do repositório **nfse_nacional_rpa** (RPA sobre o **Emissor Nacional** da NFSe).

O objetivo é garantir que **API HTTP (Fastify)**, **worker (BullMQ)**, **execuções Playwright**, **persistência de jobs (PostgreSQL/Prisma)**, **fila (Redis)** e **armazenamento de artefatos (local ou S3)** usem a mesma linguagem operacional, com rastreabilidade ponta a ponta, baixo risco de vazamento de dados sensíveis e suporte consistente à operação.

Este padrão é **normativo** para o repositório. Novas implementações devem segui-lo por padrão.

---

## 2. Escopo e posição arquitetural

### 2.1 Escopo

Este padrão cobre:

- [`src/server.ts`](../src/server.ts) — API Fastify (execução síncrona e orquestração de respostas)
- [`src/worker.ts`](../src/worker.ts) — consumo de fila BullMQ e execução de jobs
- [`src/orchestrator/`](../src/orchestrator/) — fluxo contribuinte (login, listagens, downloads)
- [`src/steps/`](../src/steps/) — macro-etapas Playwright (portal, login, emitidas, recebidas, paginação, XML)
- [`src/browser/`](../src/browser/) — sessão do navegador, screenshots
- [`src/queue/`](../src/queue/) — conexão Redis e fila contribuinte
- [`src/jobs/`](../src/jobs/) — repositório Prisma de jobs assíncronos
- [`src/routes/`](../src/routes/) — rotas HTTP (ex.: jobs assíncronos)
- [`src/storage/`](../src/storage/) — XMLs, logs e artefatos (local ou S3)
- [`src/webhook/`](../src/webhook/) — entrega de webhook ao final do job
- [`src/config/`](../src/config/) — parâmetros de execução e seletores
- [`src/cli.ts`](../src/cli.ts) — execução local opcional (mesmas regras de observabilidade quando instrumentada)

Fluxo lógico resumido:

```
Cliente HTTP → Fastify → (síncrono: orquestrador + Playwright | assíncrono: PG + BullMQ)
                              ↓
Worker BullMQ → Prisma (job) → orquestrador → Playwright → portal → XML → storage (local/S3) → webhook
```

### 2.2 Papel do Sentry e do OpenTelemetry

- **Sentry** é o hub principal de observabilidade da v1 para:
  - errors
  - logs (quando habilitados no SDK)
  - traces
  - metrics (quando adotados no projeto)
- **OpenTelemetry** como camada universal de instrumentação é **desejável** para spans e contexto distribuído, mas **não é obrigatório no dia zero**.
- A **v1 prática** recomendada neste repo é o SDK **`@sentry/node`**, com integração ao **Fastify** quando disponível na versão escolhida, inicializado de forma consistente no processo da API e no processo do worker.

### 2.3 Separação conceitual

Este padrão separa dois conceitos:

- **telemetria operacional**
  - usada para observar saúde, performance, falhas, retries e comportamento técnico do sistema
- **auditoria / rastre de negócio**
  - usada para trilha funcional persistida (ex.: linhas de job no PostgreSQL, estado da execução, artefatos armazenados)

Regra obrigatória:

- estado persistido de job não substitui tracing/logging
- tracing/logging não substitui o modelo de dados e retenção definidos para jobs e artefatos

---

## 3. Estado atual do projeto

**O Sentry ainda não está integrado** no código deste repositório. Este documento define o **alvo normativo** para quando a integração for implementada.

Base operacional já existente:

- **Fastify** com logger **Pino** e `correlation_id` na borda via `genReqId` e header `X-Correlation-Id`
- **Logger por execução** em arquivo ([`src/logger/index.ts`](../src/logger/index.ts)), com envio opcional ao **S3** no fechamento do run
- **Worker** com linhas de log JSON em console para eventos operacionais (ex.: purge, job não encontrado)
- **Orquestrador** e steps já emitem logs estruturados com `meta` (fase, página, contagens, etc.)

Arquivos relevantes para evoluir com Sentry (referência de bootstrap):

- [`src/server.ts`](../src/server.ts)
- [`src/worker.ts`](../src/worker.ts)
- [`src/logger/index.ts`](../src/logger/index.ts)
- [`src/orchestrator/index.ts`](../src/orchestrator/index.ts)

---

## 4. Princípios obrigatórios

### 4.1 Princípios gerais

- toda operação crítica deve ser observável
- toda observabilidade deve ser segura por padrão
- logs devem ser estruturados
- traces devem atravessar API, worker e interações relevantes (fila, browser, storage) quando instrumentados
- métricas devem ser agregáveis e com cardinalidade controlada
- erros devem carregar contexto suficiente para diagnóstico sem expor payload sensível

### 4.2 Regras de design

- usar contexto estruturado em propriedades, não concatenar contexto só na mensagem
- priorizar nomes curtos, consistentes e estáveis
- manter a mesma taxonomia entre logs, spans e métricas
- evitar tags com valores livres de alta cardinalidade
- padronizar a classificação entre erro técnico, erro transitório e falha de negócio/portal (ex.: sessão inválida, período sem registros tratado como fluxo normal)

### 4.3 Regra de adoção

Toda nova feature que envolva:

- operação HTTP
- job assíncrono ou alteração de estado de job
- automação de browser ou nova etapa no portal
- acesso a dependência externa (portal, S3, Redis, PostgreSQL)
- mudança relevante em armazenamento de XML ou artefatos

deve sair com instrumentação mínima aderente a este padrão (após o Sentry estar ligado).

---

## 5. Identificadores obrigatórios

Os seguintes identificadores devem estar presentes sempre que forem conhecidos no ponto da execução:

| Campo | Obrigatoriedade | Uso |
|---|---|---|
| `correlation_id` | obrigatório em toda entrada HTTP e fluxos derivados | correlação operacional com o cliente (já suportado no Fastify) |
| `trace_id` | obrigatório em toda operação instrumentada por trace | vínculo entre spans e eventos no Sentry |
| `run_id` | obrigatório durante execução do fluxo RPA | identifica uma execução completa (logs, downloads, artefatos) |
| `job_id` | obrigatório em jobs assíncronos | vínculo com linha no PostgreSQL e mensagem BullMQ |
| `nota_chave` ou `portal_row_key` | quando conhecido, sem dados sensíveis extras | referência à linha/chave no portal (nunca o XML completo) |
| `contribuinte_ref` | quando necessário discriminar execuções | **não** enviar CPF/CNPJ completos nem senha; preferir hash ou últimos dígitos acordados com compliance |
| `portal_scope` | quando útil | ex.: `emissor_nacional` (valor fixo do sistema) |
| `listagem_phase` | quando aplicável | `emitidas` \| `recebidas` |
| `environment` | obrigatório via configuração do processo | `local`, `development`, `staging`, `production` |
| `service.name` | obrigatório na configuração do Sentry | ex.: `nfse-nacional-rpa-api`, `nfse-nacional-rpa-worker` |
| `operation_name` | obrigatório para spans e logs críticos | nome canônico da operação |

Campos como `municipality_code` ou `provider_code` do mundo “municipal” **não são o foco** deste RPA nacional; se um dia forem relevantes (integrações futuras), devem seguir a mesma regra de cardinalidade e privacidade.

### 5.1 Regras de propagação

- `correlation_id` nasce na borda HTTP ou é aceito do chamador quando confiável
- `trace_id` nasce no trace atual do request ou do job
- jobs assíncronos devem, **quando implementado**, continuar o trace da API (ex.: propagar headers `sentry-trace` e `baggage` no payload ou metadados do job)
- logs emitidos durante a execução devem herdar `run_id`, e no worker também `job_id` quando existir

### 5.2 Regras de nomes

- usar `snake_case` para atributos lógicos de observabilidade
- usar nomes estáveis e previsíveis
- não inventar variações para o mesmo conceito (`jobId` vs `job_id` no mesmo pipeline)

---

## 6. Convenção de nomes

### 6.1 Spans

Os nomes de spans devem ser curtos, verbais e compostos por domínio e ação.

Padrão:

- `{dominio}.{acao}`
- `{dominio}.{acao}.{subacao}` quando necessário

Exemplos aprovados para este projeto:

- `api.contribuinte.execucao`
- `api.contribuinte.job_enqueue`
- `queue.contribuinte.process`
- `portal.open`
- `portal.login`
- `portal.listagem.filter`
- `portal.listagem.paginate`
- `portal.xml.download`
- `browser.session.launch`
- `storage.xml.put`
- `storage.log.flush`
- `webhook.deliver`

### 6.2 Métricas

As métricas devem seguir o padrão:

- contador de evento: `{dominio}.{acao}.count` quando necessário
- tentativa/resultado: `{dominio}.{acao}.attempt`
- duração: `{dominio}.{acao}.duration`
- backlog/estado atual: `{dominio}.{recurso}.backlog` ou `{dominio}.{recurso}.active`

Exemplos aprovados:

- `rpa.run.duration`
- `rpa.xml.download.attempt`
- `rpa.portal.step.duration`
- `api.request.duration`
- `worker.job.duration`
- `worker.queue.backlog`
- `webhook.delivery.attempt`

### 6.3 Logs

Os logs devem ter:

- mensagem curta
- contexto estruturado (`meta` em arquivo; campos Pino no HTTP)
- `operation_name` consistente com o span quando houver
- `event.name` quando o caso exigir semântica clara

Exemplos aprovados:

- `Execução contribuinte iniciada`
- `Processando página de listagem`
- `XML baixado com sucesso`
- `Retry BullMQ após falha transitória`
- `Falha definitiva no fluxo RPA`

Exemplos reprovados:

- logar XML completo da NFSe
- logar HTML completo da página
- logar objeto de configuração com senha ou cookies
- mensagem longa com payload bruto

---

## 7. Classificação de severidade

| Nível | Quando usar |
|---|---|
| `Debug` | diagnóstico local, breadcrumbs técnicos, detalhes de desenvolvimento |
| `Information` | fluxo normal, início/fim de operação, decisões esperadas |
| `Warning` | retry, timeout recuperável, seletor instável com fallback, degradação transitória do portal |
| `Error` | falha de operação com impacto na execução ou no job |
| `Fatal` ou `Critical` | indisponibilidade sistêmica, falha de bootstrap essencial (DB/Redis), corrupção de estado irrecuperável |

### 7.1 Regras práticas

- período sem notas no portal (mensagem “sem registros”): `Information`, não erro
- timeout com retry BullMQ: `Warning` até esgotar tentativas
- falha de login ou captcha/bloqueio do portal: `Error` (ou `business_error` na classificação)
- falha de inicialização que impede subir API ou worker: `Critical`

### 7.2 Classificação de tipo de erro

Além do nível de log, toda falha relevante deve tentar cair em uma destas classes:

- `technical_error`
- `transient_error`
- `business_error` (ex.: credenciais inválidas)
- `portal_error` (indisponibilidade ou mudança de UI)
- `security_error`
- `configuration_error`

Erro de infraestrutura e erro de portal/automação não devem ser agrupados como a mesma categoria sem contexto.

---

## 8. O que deve ser registrado

## 8.1 Tracing

Instrumentar obrigatoriamente (quando o Sentry/tracing estiver ativo):

- entrada HTTP na API (rotas contribuinte e jobs)
- autenticação HTTP (`api-key` quando habilitada)
- validação relevante de request quando impactar o fluxo
- criação/atualização de job e publicação na fila (modo assíncrono)
- execução do job no worker
- passos principais do orquestrador e do portal (login, filtros, listagem, paginação)
- download de XML e gravação em storage
- chamadas a S3 e operações Prisma quando fizerem parte de operação crítica
- retries BullMQ
- entrega de webhook

### 8.1.1 Spans mínimos para o fluxo canônico contribuinte

Alinhado ao orquestrador (`login` → listagem emitidas → downloads → opcional recebidas):

- `browser.session.launch`
- `portal.open`
- `portal.login`
- `portal.listagem.navigate` (emitidas / recebidas conforme config)
- `portal.listagem.filter`
- `portal.listagem.paginate`
- `portal.xml.download`
- `storage.xml.put`

Para a API assíncrona, incluir ainda:

- `api.contribuinte.job_enqueue`
- `queue.contribuinte.process`

## 8.2 Logs

Registrar:

- início e fim de operação crítica
- decisões operacionais relevantes (ex.: skip de XML existente)
- retries, timeout, indisponibilidade do portal
- falhas de validação de request (datas, parâmetros)
- falhas de bootstrap e dependências (PostgreSQL, Redis, S3)
- resultado agregado do run (contagens de linhas, XMLs, falhas)

### 8.2.1 Eventos obrigatórios em fluxos assíncronos

- job criado e enfileirado
- job iniciado pelo worker
- job concluído com sucesso
- job reprocessado (tentativa BullMQ)
- job falhou definitivamente
- webhook enviado ou falha de entrega (sem corpo com segredos)

## 8.3 Metrics

Registrar métricas agregadas para:

- quantidade de execuções iniciadas (API síncrona vs jobs)
- quantidade de jobs concluídos com sucesso vs falha
- quantidade de XMLs baixados / pulados / com falha
- duração por fase (`login`, listagem, download)
- duração total do job ou do request síncrono
- taxa de erro por etapa genérica (`portal`, `storage`, `queue`)
- retries por operação
- backlog da fila BullMQ
- tentativas e falhas de webhook (agregado)

### 8.3.1 Cardinalidade

Regras obrigatórias:

- `listagem_phase`, `result`, faixas de duração são aceitáveis em métricas agregadas
- `run_id`, `job_id`, `trace_id`, CPF/CNPJ completos e chaves livres **não** devem ser tags de métricas
- IDs únicos devem aparecer em trace/log com política de privacidade, não como dimensão de métrica de alta cardinalidade

---

## 9. O que nunca registrar

É proibido enviar para logs, traces, breadcrumbs, extras ou métricas:

- XML completo da NFSe (conteúdo do arquivo)
- HTML completo da página do portal
- cookies de sessão ou headers de autenticação do browser
- senha do contribuinte ou valor do campo senha em qualquer forma
- corpo de request/responses HTTP da API com credenciais ou payload cifrado em claro
- **`NFSE_JOB_ENCRYPTION_KEY`**, **`NFSE_API_KEYS`**, DSN do Sentry, tokens de webhook em claro
- screenshots que exponham credenciais digitadas (tratar como dado sensível; preferir recorte ou ausência em produção)
- dumps de objeto `AppConfig` ou payload de job contendo segredos

### 9.1 Dados que podem aparecer apenas de forma resumida

Quando necessário para suporte técnico, preferir:

- tamanho do arquivo ou do response
- hash do artefato (quando não reidentificar indevidamente)
- nome da operação / URL sem query sensível
- código ou classe de erro do Playwright/HTTP
- contagem de linhas na tabela ou de XMLs processados
- últimos dígitos de identificador do contribuinte **somente** se política interna permitir

### 9.2 Redaction centralizada

Toda sanitização deve passar por ponto central, preferencialmente:

- `beforeSend` / `beforeSendTransaction` do SDK Sentry (JavaScript)
- helpers dedicados de redaction para logs estruturados

Toda nova chave sensível descoberta deve ser adicionada ao ponto central de sanitização.

---

## 10. Política por ambiente

## 10.1 Ambientes cobertos

Este padrão cobre:

- `local`
- `development`
- `homologation` ou `staging`
- `production`

## 10.2 Diretrizes por ambiente

### `local`

- tracing amplo quando útil
- logs detalhados em arquivo
- envio ao Sentry opcional
- métricas podem ficar habilitadas para testes locais
- permitido maior verbosidade desde que sem dados sensíveis

### `development`

- tracing alto nos fluxos críticos
- logs informativos
- erros reais enviados ao Sentry quando `SENTRY_DSN` configurado
- boa visibilidade para onboarding e depuração

### `homologation` ou `staging`

- tracing representativo de fluxo real (incluindo interações com portal de homologação, se houver)
- métricas obrigatórias quando o produto de observabilidade estiver ativo
- dashboards e alertas devem ser validados aqui
- dados de teste devem respeitar as mesmas regras de sanitização

### `production`

- erros sempre enviados ao Sentry
- logs estruturados com volume controlado
- tracing seletivo por operação crítica (RPA é pesado; sampling baixo é aceitável exceto em spans críticos explicitamente elevados)
- métricas obrigatórias com cardinalidade controlada
- sem payload técnico bruto

## 10.3 Sampling recomendado

| Ambiente | Errors | Traces | Metrics |
|---|---|---|---|
| `local` | opcional | `1.0` nos fluxos críticos | habilitadas quando útil |
| `development` | habilitados | `1.0` nos fluxos críticos | habilitadas |
| `homologation`/`staging` | habilitados | entre `0.3` e `0.5`, com reforço nas etapas portal/browser se necessário | habilitadas |
| `production` | `1.0` para errors | entre `0.05` e `0.2`, ajustado por custo e volume do browser | habilitadas |

Regras:

- sampling de erro em produção deve capturar erros relevantes do RPA e da API
- etapas críticas (ex.: falhas de login ou de fila) podem ter sampling de trace acima do padrão do ambiente se a plataforma permitir regras por transação
- qualquer aumento temporário de trace sampling em produção deve ser explícito e reversível

---

## 11. Escopo de instrumentação por subsistema

## 11.1 API (Fastify)

Instrumentar:

- request HTTP (método, rota, status)
- autenticação por API key quando `NFSE_API_KEY_REQUIRED` estiver ativo
- validação de schema/OpenAPI
- handler de execução síncrona e rotas de jobs
- timeout longo do handler (`NFSE_API_HANDLER_TIMEOUT_MS`)
- correlação por `X-Correlation-Id`

Contexto mínimo:

- `correlation_id`
- `trace_id`
- `route`
- `http.method`
- `http.status_code`
- `environment`

## 11.2 Orquestrador e steps

Instrumentar:

- transição entre fases (emitidas / recebidas)
- aplicação de filtro de período
- listagem e paginação
- download por linha e tratamento de falhas
- decisões de skip/overwrite de XML

Contexto mínimo:

- `operation_name`
- `run_id`
- `listagem_phase`
- contagens agregadas (não linha a linha com dados sensíveis em métricas)

## 11.3 Infraestrutura

Instrumentar:

- **Prisma** / PostgreSQL em operações de job críticas
- **BullMQ** / **Redis** (conexão, falhas, tempo na fila)
- **S3** (put de XML, log, screenshot) quando `NFSE_STORAGE_BACKEND=s3`
- **Playwright** (navegação, esperas, falhas de seletor) em spans de alto nível — evitar anexar traces internos enormes por padrão

Contexto mínimo:

- `dependency.type` (ex.: `postgres`, `redis`, `s3`, `browser`)
- `dependency.name` ou recurso lógico
- `operation_name`
- `result` (sucesso/falha genérica)

## 11.4 Worker

Instrumentar:

- recebimento do job BullMQ
- continuação do trace (meta futura)
- início/fim da execução do fluxo RPA para aquele job
- retries e `attemptsMade`
- duração total
- resultado final e atualização de estado no PG

## 11.5 Portal e automação

Todo fluxo que dependa do **Emissor Nacional** deve registrar:

- nome da operação (`operation_name`)
- fase da listagem quando aplicável
- duração da etapa
- classificação do resultado (sucesso, vazio, falha técnica, falha de autenticação)
- mensagem de erro **resumida** (sem HTML)

## 11.6 Credenciais e segredos

Registrar apenas:

- fato de que credenciais foram **carregadas** (sem valores)
- falha de autenticação (tipo classificado)
- ausência de variável obrigatória de configuração

Nunca registrar:

- senha do portal ou API key em texto
- `NFSE_JOB_ENCRYPTION_KEY` ou material de criptografia
- payload de job com segredos em claro

---

## 12. Regras de implementação

### 12.1 Correlação ponta a ponta

- todo request HTTP deve manter `correlation_id` (já alinhado ao Fastify)
- execuções RPA devem sempre carregar `run_id` nos logs de arquivo
- jobs assíncronos devem carregar `job_id` e, quando implementado, compartilhar `trace_id` entre API e worker

### 12.2 Spans em interações externas e browser

- toda interação de alto nível com o portal deve ter span próprio
- o span deve carregar `operation_name`, `listagem_phase` e `result` quando conhecidos
- HTML, screenshot completo e resposta HTTP bruta **não** devem ser anexados ao evento

### 12.3 Métricas mínimas

Toda operação crítica deve registrar:

- contador de resultado
- distribuição de duração quando aplicável

### 12.4 Logs estruturados

- no HTTP: usar Pino com objetos de contexto
- no arquivo por run: usar o padrão `logger.info("msg", { ...meta })` já adotado
- evitar serializar objetos grandes ou com segredos no `meta`

### 12.5 Erros conhecidos

- falhas conhecidas devem ser classificadas (`portal_error`, `transient_error`, etc.)
- falha de seletor por mudança de UI deve ser distinguível de timeout de rede
- falhas transitórias devem ser distinguíveis para tuning de retry BullMQ

### 12.6 Ponto central de sanitização

- `beforeSend` e, quando necessário, `beforeSendTransaction` do Sentry são obrigatórios como linha central de proteção no SDK JavaScript
- redaction complementar pode existir por módulo, mas não substitui o central

---

## 13. Configuração padrão do Sentry

API e worker são **processos Node separados**; cada um deve inicializar o Sentry com o mesmo padrão de configuração, variando apenas `service.name` / integrações.

**Recomendação:** usar as variáveis de ambiente **oficiais** reconhecidas pelo ecossistema Sentry para Node (facilita documentação e tooling):

- `SENTRY_DSN`
- `SENTRY_ENVIRONMENT`
- `SENTRY_RELEASE`
- `SENTRY_TRACES_SAMPLE_RATE` (e equivalentes expostos pela versão do SDK em uso)
- opções de **profiles**, **logs** e **metrics** conforme adotadas na versão do `@sentry/node`

Evitar duplicar esses valores com prefixo customizado (`NFSE_SENTRY_*`) **a menos que** haja política corporativa explícita; se houver, mapear no código de bootstrap para as opções do SDK.

### 13.1 Regra de consistência

- nomes de ambiente (`SENTRY_ENVIRONMENT`) devem ser idênticos entre API e worker
- `SENTRY_RELEASE` deve representar a mesma versão entregue (ex.: hash Git ou versão do `package.json`)
- alterações de sample rate devem ser feitas de forma coordenada entre os processos

### 13.2 Diretriz futura

Pode evoluir para uma camada interna única de “observabilidade RPA” (wrappers de span/log métrica) para reduzir repetição entre `server.ts` e `worker.ts`. Isso é desejável, mas não é pré-requisito para adoção imediata do padrão.

**Nota:** ajustar nomes exatos das opções de inicialização à documentação da versão do `@sentry/node` escolhida no `package.json` no momento da implementação.

---

## 14. Exemplos de instrumentação

Os exemplos abaixo são **ilustrativos** (API do SDK pode variar por versão). Consulte a documentação oficial da versão instalada.

### 14.1 Rota HTTP (Fastify / Pino)

```typescript
request.log.info(
  { correlation_id: request.id, operation_name: "api.contribuinte.execucao" },
  "Execução contribuinte iniciada",
);
```

Esperado:

- `correlation_id` alinhado ao `request.id` / header
- `trace_id` ativo quando Sentry tracing estiver habilitado
- nenhuma senha ou XML no objeto de log

### 14.2 Job BullMQ no worker

```typescript
logger.info("Job RPA iniciado", {
  operation_name: "queue.contribuinte.process",
  job_id: jobId,
  run_id: runId,
  attempt: job.attemptsMade,
});
```

Esperado:

- vínculo claro entre `job_id` e `run_id`
- meta futura: continuidade de trace a partir da API
- métrica de duração ao final do processamento

### 14.3 Etapa no portal (span)

```typescript
await Sentry.startSpan({ name: "portal.login" }, async () => {
  // performLogin(...)
});
// ou tags equivalentes na versão do SDK
```

Esperado:

- um span por etapa de alto nível
- sem anexar HTML ou screenshot bruto ao evento

### 14.4 Persistência / storage

```typescript
logger.info("XML persistido", {
  operation_name: "storage.xml.put",
  run_id: runId,
  listagem_phase: "emitidas",
  storage_backend: "s3",
  // opcional: tamanho do arquivo, nunca o conteúdo
  byte_length: size,
});
```

Esperado:

- registrar backend, fase e resultado
- nunca registrar conteúdo bruto do XML

### 14.5 Captura de erro com contexto seguro

```typescript
Sentry.captureException(err, {
  tags: { error_class: "portal_error" },
  extra: {
    operation_name: "portal.login",
    run_id: runId,
    job_id: jobId,
  },
});
```

Esperado:

- contexto suficiente para suporte
- classificação do erro
- evento enviado ao Sentry sem segredo, senha ou payload sensível

---

## 15. Cenários mínimos de validação

O padrão será considerado corretamente aplicado quando os seguintes cenários estiverem cobertos:

### 15.1 Requisição API bem-sucedida (síncrona)

- preserva ou gera `correlation_id`
- trace contínuo no processo da API quando tracing habilitado
- logs de entrada e saída com latência ou status adequado
- métrica de volume/latência quando métricas estiverem ativas

### 15.2 Job assíncrono criado e processado

- registro de criação do job e enfileiramento
- worker processa com `job_id` e `run_id` nos logs/spans
- estado final refletido no PostgreSQL

### 15.3 Falha transitória com retry BullMQ

- span ou log por tentativa
- incremento visível de `attemptsMade`
- nível `Warning` até esgotar tentativas
- nenhum segredo enviado ao Sentry

### 15.4 Falha definitiva no fluxo RPA

- nível `Error` no logger e issue no Sentry
- contexto com `operation_name`, `run_id` e, se aplicável, `job_id`
- classificação coerente (`portal_error` vs `technical_error`)

### 15.5 Rastreamento entre API e worker (meta)

- quando implementado: mesmo `trace_id` ou link distribuído entre produtor e consumidor (headers `sentry-trace` / `baggage` ou equivalente suportado pelo SDK)
- duração total do job registrada

### 15.6 Sanitização

- XML e HTML omitidos dos eventos
- senha e API keys omitidas
- `NFSE_JOB_ENCRYPTION_KEY` e tokens nunca em extras ou breadcrumbs

### 15.7 Cardinalidade

- métricas agregáveis por fase/resultado
- `run_id` e `job_id` não usados como tags de métrica de alta cardinalidade

### 15.8 Automação Playwright

- spans ou logs com nomes alinhados à convenção `portal.*` / `browser.*`
- falhas de seletor com mensagem resumida e classificação útil

---

## 16. Checklist para novas features

Antes de concluir uma implementação, verificar:

- existem `correlation_id` (HTTP) e `run_id` (RPA) e, se assíncrono, `job_id`
- existem logs estruturados mínimos
- existem métrica de contador e duração para operação crítica (quando stack de metrics estiver ligada)
- spans do portal/browser têm nome e tags padronizados
- erros são classificados corretamente
- nenhum payload sensível foi exposto
- API e worker usam a mesma semântica e variáveis de ambiente Sentry para `environment` e `release`

---

## 17. Relação com outros documentos

- este documento complementa a arquitetura e o processo de testes descritos no próprio repositório
- este documento não substitui ADRs futuros (ex.: escolha definitiva de sampling em produção para RPA)
- decisões irreversíveis ou de plataforma podem gerar ADR específico

Referências neste repositório:

- [docs/RPA-NFSE-ARQUITETURA.md](RPA-NFSE-ARQUITETURA.md)
- [docs/TESTES-E-ERROS.md](TESTES-E-ERROS.md)

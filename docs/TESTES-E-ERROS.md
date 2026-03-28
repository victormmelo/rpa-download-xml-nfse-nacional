# Registro de testes e erros — RPA NFSe

Use esta tabela para documentar cada falha ou teste relevante. Objetivo: avançar de forma construtiva, sem repetir os mesmos problemas.

## Como preencher

- **Data:** ISO ou `DD/MM/AAAA`.
- **Etapa:** número da tabela de fluxo em `RPA-NFSE-ARQUITETURA.md` (seção 5) ou nome curto.
- **Ambiente:** `local`, `homolog`, `prod`, etc.
- **Build/commit:** hash curto ou tag da versão testada.
- **Evidência:** caminho do log, screenshot ou trace relacionado.
- **Status:** `aberto`, `monitorando`, `corrigido`, `descartado`.

## Histórico

| Data | Etapa | Ambiente | Build/commit | Sintoma | Causa provável | Correção | Prevenção | Evidência | Status |
|------|--------|----------|--------------|---------|----------------|----------|-----------|-----------|--------|
| | | | | | | | | | |

## Testes manuais (checklist rápido)

| Data | Etapa | Ambiente | Build/commit | Cenário testado | Período / entrada | Resultado (OK / FAIL) | Evidência | Observações |
|------|--------|----------|--------------|-----------------|-------------------|------------------------|-----------|-------------|
| 2026-03-28 | 1–2 (spike) | local | (bootstrap) | `NFSE_PORTAL_URL=https://example.com` sem `NFSE_USER`/`NFSE_PASSWORD`; `npm run dev` | — | OK (esperado: exit 1 + screenshot pós-portal) | `logs/run-YYYY-MM-DD-HHmmss.log`, `artifacts/screenshots/*-no-credentials-*.png` | Valida abertura do portal, logger e captura sem credenciais. Próximo: portal NFSe real com `NFSE_USER`/`NFSE_PASSWORD` e seletores do `.env`. |
| 2026-03-28 | 8–9 (download XML) | local | (código) | `npm run dev` com credenciais + período com notas na listagem | conforme `.env` | Pendente validação real | `downloads/<runId ou period>/emitidas|recebidas/*.xml`, log com `XML: baixados=…` por fase | Implementado: GET com cookies + fallback download + menu; após emitidas, fase recebidas opcional (`NFSE_RUN_RECEBIDAS`). Registrar OK/FAIL após execução no portal real; checar idempotência (segunda execução com `pulados`). |
| 2026-03-28 | 7 (paginação) | local | (código) | Período com mais notas que uma página; `NFSE_MAX_PAGES` suficiente | — | Pendente validação real | Log `Páginas processadas`, `Processando página de listagem` | Loop: listagem + XML por página; `hasProxima`/`goToProxima`. Validar com 2+ páginas no portal Emitidas (href segue `/Notas/Emitidas?pg=…`). |

## Casos obrigatórios de validação

Registrar pelo menos um teste para cada item abaixo ao longo da evolução do projeto:

- Abertura do portal e carregamento inicial.
- Login com sucesso.
- Navegação até a listagem de notas.
- Pesquisa de período com retorno de resultados.
- Pesquisa de período sem resultados.
- Paginação com mais de uma página.
- Download de XML com arquivo válido.
- Reexecução do mesmo período sem duplicar download.
- Retomada após falha/interrupção no meio do processo.
- Tratamento de sessão expirada, timeout ou seletor quebrado.

## Convenções de preenchimento

- Uma linha no **Histórico** deve representar um problema, desvio ou aprendizado relevante.
- Uma linha em **Testes manuais** deve representar uma execução objetiva de validação.
- Quando um erro recorrente reaparecer, criar nova linha e referenciar a anterior em Observações.
- Sempre que possível, incluir `searchId` ou `runId` nas observações para cruzar com logs.
- Se o teste gerar artefatos, preferir caminhos relativos como `logs/...` e `artifacts/...`.

---

*Referência principal de arquitetura: [RPA-NFSE-ARQUITETURA.md](./RPA-NFSE-ARQUITETURA.md)*

import fs from "node:fs";
import * as Sentry from "@sentry/node";
import type { Page } from "playwright";
import type { AppConfig, EmitidasConfig, NotasListagemPhase } from "../config/index.js";
import { launchSession, saveScreenshot } from "../browser/index.js";
import type { Logger } from "../logger/index.js";
import { openPortal } from "../steps/portal.js";
import { performLogin } from "../steps/login.js";
import {
  aplicarFiltroPeriodoListagem,
  goToNotasListagem,
  listarLinhasTabelaListagem,
} from "../steps/emitidas.js";
import { downloadXmlsFromNotasTable } from "../steps/download-xml-emitidas.js";
import {
  goToProximaPaginaListagem,
  hasProximaPaginaListagem,
} from "../steps/paginacao-emitidas.js";
import { createFlowArtifactStamp } from "./run-id.js";

export { createRunId } from "./run-id.js";

function ensureDirs(config: AppConfig): void {
  const dirs =
    config.storage.mode === "local"
      ? [
          config.paths.downloads,
          config.paths.logs,
          config.paths.data,
          config.paths.artifacts,
          config.paths.screenshots,
        ]
      : [config.paths.data, config.paths.artifacts];
  for (const p of dirs) {
    fs.mkdirSync(p, { recursive: true });
  }
}

export interface ListagemPhaseResult {
  linhasListadas: number;
  paginasProcessadas: number;
  xmlBaixados: number;
  xmlPulados: number;
  xmlFalhas: number;
  /** Linhas com link de XML válido classificadas como ativas (sem ícone de cancelada). */
  notasAtivas: number;
  /** Linhas com link de XML válido classificadas como canceladas na coluna situação. */
  notasCanceladas: number;
  downloadDir?: string;
}

function emptyListagemPhase(): ListagemPhaseResult {
  return {
    linhasListadas: 0,
    paginasProcessadas: 0,
    xmlBaixados: 0,
    xmlPulados: 0,
    xmlFalhas: 0,
    notasAtivas: 0,
    notasCanceladas: 0,
  };
}

export interface FlowResult {
  ok: boolean;
  runId: string;
  screenshotPath?: string;
  screenshotPathRecebidas?: string;
  exitCode: number;
  errorMessage?: string;
  emitidas: ListagemPhaseResult;
  recebidas?: ListagemPhaseResult;
}

const MAX_LINHAS_LOG = 30;

async function processarListagemNotas(
  page: Page,
  log: Logger,
  config: AppConfig,
  listagem: EmitidasConfig,
  runId: string,
  phase: NotasListagemPhase,
): Promise<ListagemPhaseResult> {
  let linhasTotal = 0;
  let paginasProcessadas = 0;
  let xmlBaixados = 0;
  let xmlPulados = 0;
  let xmlFalhas = 0;
  let notasAtivas = 0;
  let notasCanceladas = 0;
  let downloadDir: string | undefined;

  const maxPages = listagem.maxPages;

  for (let pagina = 1; pagina <= maxPages; pagina += 1) {
    await Sentry.startSpan(
      {
        name: "portal.listagem.paginate",
        op: "browser",
        attributes: {
          listagem_phase: phase,
          pagina,
        },
      },
      async () => {
        log.info("Processando página de listagem", { fase: phase, pagina, maxPages });

        const linhas = await listarLinhasTabelaListagem(
          page,
          log,
          listagem,
          config.defaultTimeoutMs,
        );
        linhasTotal += linhas.length;
        paginasProcessadas = pagina;

        const limite = Math.min(linhas.length, MAX_LINHAS_LOG);
        for (let i = 0; i < limite; i++) {
          const L = linhas[i]!;
          log.info(`Nota/listagem [${phase}] p${pagina} linha ${i + 1}`, {
            texto: L.texto.slice(0, 2000),
          });
        }
        if (linhas.length > MAX_LINHAS_LOG) {
          log.info("Demais linhas omitidas do log nesta página", {
            fase: phase,
            pagina,
            total: linhas.length,
            logadas: MAX_LINHAS_LOG,
          });
        }

        if (linhas.length > 0) {
          const dl = await Sentry.startSpan(
            {
              name: "portal.xml.download",
              op: "browser",
              attributes: { listagem_phase: phase, pagina },
            },
            () =>
              downloadXmlsFromNotasTable(
                page,
                log,
                listagem,
                config,
                config.navigationTimeoutMs,
                config.defaultTimeoutMs,
                runId,
                phase,
              ),
          );
          xmlBaixados += dl.baixados;
          xmlPulados += dl.pulados;
          xmlFalhas += dl.falhas;
          notasAtivas += dl.notasAtivas;
          notasCanceladas += dl.notasCanceladas;
          downloadDir = dl.downloadDir;
        } else if (pagina === 1) {
          log.info("Sem linhas na tabela (primeira página); downloads de XML ignorados", {
            fase: phase,
          });
        }
      },
    );

    if (pagina >= maxPages) {
      if (await hasProximaPaginaListagem(page, listagem)) {
        log.warn("NFSE_MAX_PAGES atingido; pode haver páginas não processadas", {
          fase: phase,
          maxPages,
        });
      }
      break;
    }

    const temProxima = await hasProximaPaginaListagem(page, listagem);
    if (!temProxima) {
      log.info("Fim da paginação", { fase: phase, paginasProcessadas: pagina });
      break;
    }

    const avancou = await goToProximaPaginaListagem(
      page,
      log,
      listagem,
      config.navigationTimeoutMs,
      config.defaultTimeoutMs,
    );
    if (!avancou) {
      log.warn("Não foi possível avançar para a próxima página; encerrando loop", { fase: phase });
      break;
    }
  }

  return {
    linhasListadas: linhasTotal,
    paginasProcessadas,
    xmlBaixados,
    xmlPulados,
    xmlFalhas,
    notasAtivas,
    notasCanceladas,
    downloadDir,
  };
}

/**
 * Fluxo contribuinte: login → Notas emitidas → filtro → listagem/XML/paginação → (opcional) Notas recebidas com o mesmo pipeline.
 */
export async function runContribuinteFlow(
  config: AppConfig,
  log: Logger,
  headless: boolean,
  runId: string,
): Promise<FlowResult> {
  ensureDirs(config);

  log.info("Run started", {
    runId,
    headless,
    portalUrl: config.portalUrl,
    emitidasUrl: config.emitidas.url,
    recebidasUrl: config.recebidas.url,
    runRecebidas: config.runRecebidas,
    hasCredentials: Boolean(config.credentials),
  });

  const session = await Sentry.startSpan(
    { name: "browser.session.launch", op: "browser" },
    () => launchSession(config, headless),
  );
  const stamp = createFlowArtifactStamp(config.runIdTimeZone);

  const fail = (
    shot: string | undefined,
    code: number,
    message: string,
  ): FlowResult => ({
    ok: false,
    runId,
    screenshotPath: shot,
    exitCode: code,
    errorMessage: message,
    emitidas: emptyListagemPhase(),
  });

  try {
    await Sentry.startSpan({ name: "portal.open", op: "browser" }, () =>
      openPortal(session.page, log, config.portalUrl),
    );

    if (!config.credentials) {
      const shot = await saveScreenshot(
        session.page,
        config,
        `${runId}-no-credentials-${stamp}.png`,
      );
      log.error("Credenciais não configuradas; screenshot pós-portal salvo", { shot });
      return fail(shot, 1, "Missing NFSE_USER/NFSE_PASSWORD");
    }

    await Sentry.startSpan({ name: "portal.login", op: "browser" }, () =>
      performLogin(session.page, log, config),
    );
    log.info("Login concluído");

    await Sentry.startSpan(
      {
        name: "portal.listagem.navigate",
        op: "browser",
        attributes: { listagem_phase: "emitidas" },
      },
      () =>
        goToNotasListagem(
          session.page,
          log,
          config.emitidas.url,
          config.navigationTimeoutMs,
          "Notas emitidas",
        ),
    );

    await Sentry.startSpan(
      {
        name: "portal.listagem.filter",
        op: "browser",
        attributes: { listagem_phase: "emitidas" },
      },
      () =>
        aplicarFiltroPeriodoListagem(
          session.page,
          log,
          config.emitidas,
          config.navigationTimeoutMs,
          config.defaultTimeoutMs,
        ),
    );

    const emitidas = await processarListagemNotas(
      session.page,
      log,
      config,
      config.emitidas,
      runId,
      "emitidas",
    );

    const shotEmitidas = await saveScreenshot(
      session.page,
      config,
      `${runId}-after-emitidas-listagem-${stamp}.png`,
    );
    log.info("Fase emitidas concluída", {
      screenshot: shotEmitidas,
      ...emitidas,
    });

    let recebidas: ListagemPhaseResult | undefined;
    let shotRecebidas: string | undefined;

    if (config.runRecebidas) {
      await Sentry.startSpan(
        {
          name: "portal.listagem.navigate",
          op: "browser",
          attributes: { listagem_phase: "recebidas" },
        },
        () =>
          goToNotasListagem(
            session.page,
            log,
            config.recebidas.url,
            config.navigationTimeoutMs,
            "Notas recebidas",
          ),
      );

      await Sentry.startSpan(
        {
          name: "portal.listagem.filter",
          op: "browser",
          attributes: { listagem_phase: "recebidas" },
        },
        () =>
          aplicarFiltroPeriodoListagem(
            session.page,
            log,
            config.recebidas,
            config.navigationTimeoutMs,
            config.defaultTimeoutMs,
          ),
      );

      recebidas = await processarListagemNotas(
        session.page,
        log,
        config,
        config.recebidas,
        runId,
        "recebidas",
      );

      shotRecebidas = await saveScreenshot(
        session.page,
        config,
        `${runId}-after-recebidas-listagem-${stamp}.png`,
      );
      log.info("Fase recebidas concluída", {
        screenshot: shotRecebidas,
        ...recebidas,
      });
    } else {
      log.info("NFSE_RUN_RECEBIDAS desativado; pulando Notas recebidas");
    }

    log.info("Fluxo concluído com sucesso", {
      emitidas,
      recebidas,
    });

    return {
      ok: true,
      runId,
      screenshotPath: shotEmitidas,
      screenshotPathRecebidas: shotRecebidas,
      exitCode: 0,
      emitidas,
      recebidas,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (Sentry.isEnabled()) {
      Sentry.captureException(err instanceof Error ? err : new Error(message), {
        tags: { error_class: "portal_error" },
        extra: { operation_name: "rpa.contribuinte_flow", run_id: runId },
      });
    }
    log.error("Fluxo falhou", { message, stack: err instanceof Error ? err.stack : undefined });
    let shot: string | undefined;
    try {
      shot = await saveScreenshot(session.page, config, `${runId}-failure-${stamp}.png`);
      log.info("Screenshot de falha salvo", { shot });
    } catch {
      log.warn("Não foi possível salvar screenshot de falha");
    }
    return { ...fail(shot, 1, message), emitidas: emptyListagemPhase() };
  } finally {
    await session.close();
    log.info("Run finished", { runId });
  }
}

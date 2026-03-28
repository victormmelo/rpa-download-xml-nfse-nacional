import type { Page } from "playwright";
import type { AppConfig, EmitidasConfig } from "../config/index.js";
import type { Logger } from "../logger/index.js";
import { locatorFromSelector } from "./locator.js";

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Após filtrar ou mudar de página, aguarda mensagem “sem registros” ou linhas na tabela (o que aparecer primeiro).
 * Exportada para reutilização após navegação de paginação, se necessário.
 */
export async function aguardarTabelaOuSemRegistros(
  page: Page,
  log: Logger,
  listagem: EmitidasConfig,
  defaultTimeoutMs: number,
): Promise<"empty" | "has_rows"> {
  const e = listagem;
  const emptyLoc = locatorFromSelector(page, e.semRegistrosSelector).first();
  const rows = locatorFromSelector(page, e.rowSelector);
  const deadline = Date.now() + defaultTimeoutMs;

  while (Date.now() < deadline) {
    const emptyVisible = await emptyLoc.isVisible().catch(() => false);
    if (emptyVisible) {
      const texto = (await emptyLoc.innerText()).replace(/\s+/g, " ").trim();
      log.info("Período sem notas (portal)", {
        mensagem: texto,
        seletor: e.semRegistrosSelector,
      });
      return "empty";
    }

    const n = await rows.count();
    if (n > 0) {
      // Não exigir isVisible na primeira linha: grades/scroll podem dar falso negativo.
      return "has_rows";
    }

    await delay(250);
  }

  log.warn("Timeout aguardando listagem ou span sem registros; seguindo leitura da tabela", {
    semRegistrosSelector: e.semRegistrosSelector,
    rowSelector: e.rowSelector,
  });
  const fallbackEmpty = await emptyLoc.isVisible().catch(() => false);
  return fallbackEmpty ? "empty" : "has_rows";
}

/**
 * Navega para uma listagem de notas (emitidas ou recebidas), após sessão autenticada.
 */
export async function goToNotasListagem(
  page: Page,
  log: Logger,
  url: string,
  navigationTimeoutMs: number,
  rotulo: string,
): Promise<void> {
  log.info(`Navegando para ${rotulo}`, { url });
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: navigationTimeoutMs });
  log.info(`${rotulo} carregada (domcontentloaded)`);
}

export async function goToNotasEmitidas(
  page: Page,
  log: Logger,
  url: string,
  navigationTimeoutMs: number,
): Promise<void> {
  await goToNotasListagem(page, log, url, navigationTimeoutMs, "Notas emitidas");
}

/**
 * Preenche data inicial/final e aciona o botão Filtrar.
 */
export async function aplicarFiltroPeriodoListagem(
  page: Page,
  log: Logger,
  listagem: EmitidasConfig,
  navigationTimeoutMs: number,
  defaultTimeoutMs: number,
): Promise<void> {
  const e = listagem;
  log.info("Aplicando filtro de período", {
    dataInicio: e.dataInicioValor,
    dataFim: e.dataFimValor,
  });

  const inicio = locatorFromSelector(page, e.dataInicioSelector).first();
  const fim = locatorFromSelector(page, e.dataFimSelector).first();
  await inicio.waitFor({ state: "visible", timeout: defaultTimeoutMs });
  await inicio.click();
  await inicio.fill("");
  await inicio.fill(e.dataInicioValor);

  await fim.click();
  await fim.fill("");
  await fim.fill(e.dataFimValor);

  await locatorFromSelector(page, e.filtrarSelector).first().click();
  log.info("Botão filtrar acionado; aguardando atualização da listagem");

  await page.waitForLoadState("networkidle", { timeout: navigationTimeoutMs }).catch(() => {
    log.warn("networkidle não atingido após filtrar; seguindo leitura da tabela");
  });
}

export async function aplicarFiltroPeriodoEmitidas(
  page: Page,
  log: Logger,
  config: AppConfig,
): Promise<void> {
  await aplicarFiltroPeriodoListagem(
    page,
    log,
    config.emitidas,
    config.navigationTimeoutMs,
    config.defaultTimeoutMs,
  );
}

export interface LinhaListagem {
  /** Índice 0-based na lista de tr retornados pelo seletor. */
  index: number;
  /** Texto visível da linha (normalizado). */
  texto: string;
}

/**
 * Lê linhas da tabela de resultados após o filtro.
 */
export async function listarLinhasTabelaListagem(
  page: Page,
  log: Logger,
  listagem: EmitidasConfig,
  defaultTimeoutMs: number,
): Promise<LinhaListagem[]> {
  const resultado = await aguardarTabelaOuSemRegistros(page, log, listagem, defaultTimeoutMs);
  if (resultado === "empty") {
    log.info("Leitura da tabela: nenhuma linha (período vazio confirmado pelo portal)");
    return [];
  }

  const sel = listagem.rowSelector;
  const rows = locatorFromSelector(page, sel);
  const n = await rows.count();
  if (n === 0) {
    log.info("Nenhuma linha no seletor da tabela após aguardar resultado", {
      seletor: sel,
      dica: "Confira o seletor de linhas ou se o portal exibiu outra mensagem.",
    });
  }
  const linhas: LinhaListagem[] = [];

  for (let i = 0; i < n; i++) {
    const raw = (await rows.nth(i).innerText()).replace(/\s+/g, " ").trim();
    if (!raw) continue;
    linhas.push({ index: i, texto: raw });
  }

  log.info("Leitura da tabela concluída", { linhasEncontradas: linhas.length, seletor: sel });
  return linhas;
}

export async function listarLinhasTabelaEmitidas(
  page: Page,
  log: Logger,
  config: AppConfig,
): Promise<LinhaListagem[]> {
  return listarLinhasTabelaListagem(page, log, config.emitidas, config.defaultTimeoutMs);
}

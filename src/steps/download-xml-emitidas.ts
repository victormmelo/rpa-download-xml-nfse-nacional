import fs from "node:fs";
import path from "node:path";
import type { Download, Locator, Page } from "playwright";
import type { AppConfig, EmitidasConfig, NotasListagemPhase } from "../config/index.js";
import { resolveListagemDownloadDir } from "../storage/layout.js";
import { createXmlSink } from "../storage/xml-sink.js";
import type { Logger } from "../logger/index.js";
import { applyCstatCancelada, isPlausibleXml } from "../util/xml.js";
import { locatorFromSelector } from "./locator.js";

export interface DownloadXmlResult {
  baixados: number;
  pulados: number;
  falhas: number;
  /** Linhas com link/id válidos: situação conforme coluna do portal (ativa vs cancelada). */
  notasAtivas: number;
  notasCanceladas: number;
  /** Caminho local da pasta de XMLs ou URI `s3://bucket/prefix/.../`. */
  downloadDir: string;
}

export { resolveListagemDownloadDir } from "../storage/layout.js";

/** Compat: equivalente a `resolveListagemDownloadDir` com fase emitidas (layout antigo `downloads/runId/`). */
export function resolveEmitidasDownloadDir(config: AppConfig, runId: string): string {
  return resolveListagemDownloadDir(config.paths, config.emitidas, runId, "emitidas");
}

async function tryDownloadViaRequest(
  page: Page,
  url: string,
  navigationTimeoutMs: number,
): Promise<{ ok: true; body: string } | { ok: false; reason: string }> {
  const res = await page.context().request.get(url, { timeout: navigationTimeoutMs });
  const status = res.status();
  if (!res.ok()) {
    return { ok: false, reason: `HTTP ${status}` };
  }
  const body = await res.text();
  if (!body || body.length < 50) {
    return { ok: false, reason: "corpo vazio ou curto demais" };
  }
  if (!isPlausibleXml(body)) {
    return { ok: false, reason: "corpo não parece XML" };
  }
  return { ok: true, body };
}

async function saveDownloadToFile(download: Download, targetPath: string): Promise<void> {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  await download.saveAs(targetPath);
}

async function rowIndicaCancelada(row: Locator, situacaoCanceladaSelector: string): Promise<boolean> {
  return (await row.locator(situacaoCanceladaSelector).count()) > 0;
}

function patchBodyIfCancelada(body: string, cancelada: boolean, log: Logger, id: string): string {
  if (!cancelada) return body;
  const { out, matchCount } = applyCstatCancelada(body);
  if (matchCount === 0) {
    log.warn("Nota cancelada na listagem, mas não há <cStat> no XML para ajustar", { id });
    return body;
  }
  log.info("XML ajustado para cancelada (cStat=200)", { id, ocorrenciasCStat: matchCount });
  return out;
}

async function tryDownloadViaClick(
  page: Page,
  rowLocator: Locator,
  xmlLinkSelector: string,
  menuTriggerSelector: string | undefined,
  targetPath: string,
  cancelada: boolean,
  log: Logger,
  defaultTimeoutMs: number,
): Promise<boolean> {
  const link = rowLocator.locator(xmlLinkSelector).first();

  try {
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: defaultTimeoutMs }),
      link.click({ force: true, timeout: defaultTimeoutMs }),
    ]);
    await saveDownloadToFile(download, targetPath);
    const raw = fs.readFileSync(targetPath, "utf8");
    const patched = patchBodyIfCancelada(raw, cancelada, log, path.basename(targetPath, ".xml"));
    if (patched !== raw) {
      fs.writeFileSync(targetPath, patched, "utf8");
    }
    log.info("XML obtido via evento download (clique forçado no link)", {
      arquivo: path.basename(targetPath),
    });
    return true;
  } catch (e1) {
    const m1 = e1 instanceof Error ? e1.message : String(e1);
    log.warn("Clique forçado no link XML não gerou download", { message: m1 });
  }

  if (!menuTriggerSelector) return false;

  try {
    await rowLocator.locator(menuTriggerSelector).first().click({ timeout: defaultTimeoutMs });
    await rowLocator.locator(".menu-content").first().waitFor({
      state: "visible",
      timeout: 10_000,
    });
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: defaultTimeoutMs }),
      link.click({ timeout: defaultTimeoutMs }),
    ]);
    await saveDownloadToFile(download, targetPath);
    const raw2 = fs.readFileSync(targetPath, "utf8");
    const patched2 = patchBodyIfCancelada(raw2, cancelada, log, path.basename(targetPath, ".xml"));
    if (patched2 !== raw2) {
      fs.writeFileSync(targetPath, patched2, "utf8");
    }
    log.info("XML obtido via menu da linha + download", { arquivo: path.basename(targetPath) });
    return true;
  } catch (e2) {
    log.error("Fallback menu + clique no XML falhou", {
      message: e2 instanceof Error ? e2.message : String(e2),
    });
    return false;
  }
}

/**
 * Para cada linha da tabela, baixa o XML (GET autenticado; fallback por download do Playwright).
 */
export async function downloadXmlsFromNotasTable(
  page: Page,
  log: Logger,
  listagem: EmitidasConfig,
  config: AppConfig,
  navigationTimeoutMs: number,
  defaultTimeoutMs: number,
  runId: string,
  phase: NotasListagemPhase,
): Promise<DownloadXmlResult> {
  const e = listagem;
  const sink = createXmlSink(config, listagem, runId, phase);
  sink.ensureParentDirs();

  const rows = locatorFromSelector(page, e.rowSelector);
  const n = await rows.count();
  let baixados = 0;
  let pulados = 0;
  let falhas = 0;
  let notasAtivas = 0;
  let notasCanceladas = 0;

  log.info("Iniciando downloads de XML", { fase: phase, linhas: n, downloadDir: sink.storageLocation });

  for (let i = 0; i < n; i++) {
    const row = rows.nth(i);
    const dataChave = (await row.getAttribute("data-chave")) ?? "";
    const cancelada = await rowIndicaCancelada(row, e.situacaoCanceladaSelector);
    const link = row.locator(e.xmlLinkSelector).first();
    const href = await link.getAttribute("href");

    if (!href) {
      log.warn("Linha sem link de XML", { index: i + 1, dataChavePreview: dataChave.slice(0, 16) });
      falhas += 1;
      continue;
    }

    const id = nfseIdFromHref(href);
    if (!id) {
      log.warn("Não foi possível extrair id do href", { index: i + 1, href: href.slice(0, 80) });
      falhas += 1;
      continue;
    }

    if (cancelada) {
      notasCanceladas += 1;
    } else {
      notasAtivas += 1;
    }

    if (await sink.shouldSkip(id)) {
      log.info("XML já existe e parece válido; pulando (NFSE_XML_IF_EXISTS=skip)", { id });
      pulados += 1;
      continue;
    }

    const absoluteUrl = resolveAbsoluteUrl(e.siteOrigin, href);
    const req = await tryDownloadViaRequest(page, absoluteUrl, navigationTimeoutMs);

    if (req.ok) {
      const body = patchBodyIfCancelada(req.body, cancelada, log, id);
      await sink.writeFromString(id, body);
      log.info("XML baixado via request", { id });
      baixados += 1;
      continue;
    }

    log.warn("GET do XML falhou; tentando fallback por download", {
      id,
      reason: req.reason,
    });

    const targetPath = sink.pathForPlaywrightSave(id);
    const clicked = await tryDownloadViaClick(
      page,
      row,
      e.xmlLinkSelector,
      e.menuTriggerSelector,
      targetPath,
      cancelada,
      log,
      defaultTimeoutMs,
    );

    if (clicked && (await sink.afterPlaywrightSave(id))) {
      baixados += 1;
    } else if (clicked) {
      log.warn("Download salvo mas validação falhou", { id, targetPath });
      falhas += 1;
    } else {
      falhas += 1;
    }
  }

  log.info("Downloads de XML finalizados", {
    fase: phase,
    baixados,
    pulados,
    falhas,
    notasAtivas,
    notasCanceladas,
    downloadDir: sink.storageLocation,
  });
  return {
    baixados,
    pulados,
    falhas,
    notasAtivas,
    notasCanceladas,
    downloadDir: sink.storageLocation,
  };
}

function nfseIdFromHref(href: string): string | null {
  const m = href.match(/\/Notas\/Download\/NFSe\/([^/?#]+)/i);
  return m?.[1] ?? null;
}

function resolveAbsoluteUrl(origin: string, href: string): string {
  const base = origin.endsWith("/") ? origin : `${origin}/`;
  return new URL(href, base).href;
}

export async function downloadXmlsFromEmitidasTable(
  page: Page,
  log: Logger,
  config: AppConfig,
  runId: string,
): Promise<DownloadXmlResult> {
  return downloadXmlsFromNotasTable(
    page,
    log,
    config.emitidas,
    config,
    config.navigationTimeoutMs,
    config.defaultTimeoutMs,
    runId,
    "emitidas",
  );
}

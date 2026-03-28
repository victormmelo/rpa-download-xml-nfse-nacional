import type { Page } from "playwright";
import type { AppConfig, EmitidasConfig } from "../config/index.js";
import type { Logger } from "../logger/index.js";
import { locatorFromSelector } from "./locator.js";

function resolveAbsoluteUrl(origin: string, href: string): string {
  const base = origin.endsWith("/") ? origin : `${origin}/`;
  return new URL(href, base).href;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function paginationExists(page: Page, listagem: EmitidasConfig): Promise<boolean> {
  const root = locatorFromSelector(page, listagem.paginationRootSelector);
  return (await root.count()) > 0;
}

export async function hasProximaPaginaListagem(page: Page, listagem: EmitidasConfig): Promise<boolean> {
  if (!(await paginationExists(page, listagem))) return false;
  const next = locatorFromSelector(page, listagem.paginationNextSelector);
  return (await next.count()) > 0;
}

export async function hasProximaPaginaEmitidas(page: Page, config: AppConfig): Promise<boolean> {
  return hasProximaPaginaListagem(page, config.emitidas);
}

async function activePageLabel(page: Page, listagem: EmitidasConfig): Promise<string> {
  const a = locatorFromSelector(page, listagem.paginationActiveSelector).first();
  return (await a.innerText().catch(() => "")).replace(/\s+/g, " ").trim();
}

/**
 * Avança para a próxima página da listagem (`ul.pagination` → Próxima).
 */
export async function goToProximaPaginaListagem(
  page: Page,
  log: Logger,
  listagem: EmitidasConfig,
  navigationTimeoutMs: number,
  defaultTimeoutMs: number,
): Promise<boolean> {
  const e = listagem;
  if (!(await hasProximaPaginaListagem(page, listagem))) {
    log.info("Sem próxima página (paginação ausente ou controle desabilitado)");
    return false;
  }

  const urlBefore = page.url();
  const labelBefore = await activePageLabel(page, listagem);
  const next = locatorFromSelector(page, e.paginationNextSelector).first();
  const href = (await next.getAttribute("href"))?.trim() ?? "";

  const navigableHref =
    href &&
    !href.toLowerCase().startsWith("javascript") &&
    href !== "#" &&
    !href.startsWith("javascript:");

  const abs = navigableHref ? resolveAbsoluteUrl(e.siteOrigin, href) : null;

  try {
    log.info("Indo para próxima página (clique no link Próxima)");
    await next.click({ timeout: defaultTimeoutMs });
    await page.waitForLoadState("domcontentloaded", { timeout: navigationTimeoutMs });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log.warn("Clique em Próxima falhou; tentando goto", { message: msg });
    if (abs) {
      try {
        await page.goto(abs, {
          waitUntil: "domcontentloaded",
          timeout: navigationTimeoutMs,
        });
      } catch (err2) {
        log.error("goto de fallback falhou", {
          message: err2 instanceof Error ? err2.message : String(err2),
        });
        return false;
      }
    } else {
      return false;
    }
  }

  await page.waitForLoadState("networkidle", { timeout: navigationTimeoutMs }).catch(() => {
    log.warn("networkidle não atingido após mudança de página");
  });

  const urlAfter = page.url();
  const labelAfter = await activePageLabel(page, listagem);
  if (urlAfter === urlBefore && labelAfter === labelBefore) {
    log.warn("Anti-loop: URL e rótulo da página ativa inalterados após avançar");
    return false;
  }

  if (e.paginationDelayMs > 0) {
    await delay(e.paginationDelayMs);
  }

  log.info("Página de listagem avançada", { urlApos: urlAfter.slice(0, 100), paginaAtiva: labelAfter });
  return true;
}

export async function goToProximaPaginaEmitidas(
  page: Page,
  log: Logger,
  config: AppConfig,
): Promise<boolean> {
  return goToProximaPaginaListagem(
    page,
    log,
    config.emitidas,
    config.navigationTimeoutMs,
    config.defaultTimeoutMs,
  );
}

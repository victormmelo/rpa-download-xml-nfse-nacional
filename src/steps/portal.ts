import type { Page } from "playwright";
import type { Logger } from "../logger/index.js";

/**
 * Etapa 1 — Abrir portal (URL base).
 * Pré-condição: página criada. Pós-condição: navegação concluída (network idle aproximado).
 */
export async function openPortal(
  page: Page,
  log: Logger,
  portalUrl: string,
): Promise<void> {
  log.info("Abrindo portal", { portalUrl });
  await page.goto(portalUrl, { waitUntil: "domcontentloaded" });
  log.info("Portal carregado (domcontentloaded)");
}

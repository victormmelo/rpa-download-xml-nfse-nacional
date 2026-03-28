import type { Page } from "playwright";
import type { AppConfig } from "../config/index.js";
import type { Logger } from "../logger/index.js";
import { locatorFromSelector } from "./locator.js";

/**
 * Etapa 2 — Login usuário/senha no Emissor Nacional (`/EmissorNacional/Login`).
 * Seletores: `NFSE_LOGIN_*` no `.env` ou defaults em `config` (#Inscricao, #Senha, XPath do botão).
 * Documentação: docs/RPA-NFSE-ARQUITETURA.md seção 5.
 */
export async function performLogin(
  page: Page,
  log: Logger,
  config: AppConfig,
): Promise<void> {
  const cred = config.credentials;
  if (!cred) {
    throw new Error(
      "Credenciais ausentes: defina NFSE_USER e NFSE_PASSWORD no .env para o spike de login.",
    );
  }

  const sel = config.loginSelectors;
  log.info("Iniciando login (seletores via env)", {
    userSelector: sel.user,
    passwordSelector: sel.password,
    submitSelector: sel.submit,
    hasEntrySelector: Boolean(sel.entry),
  });

  if (sel.entry) {
    await locatorFromSelector(page, sel.entry).first().click();
    log.info("Clique em etapa inicial (NFSE_LOGIN_ENTRY_SELECTOR)");
  }

  await locatorFromSelector(page, sel.user).first().fill(cred.user);
  await locatorFromSelector(page, sel.password).first().fill(cred.password);
  await locatorFromSelector(page, sel.submit).first().click();

  log.info("Formulário de login enviado; aguardando navegação");
  await page.waitForLoadState("networkidle", { timeout: config.navigationTimeoutMs }).catch(() => {
    log.warn("networkidle não atingido após login; continuando");
  });
  log.info("Login: fluxo de submissão concluído");
}

#!/usr/bin/env node
import dotenv from "dotenv";
import process from "node:process";
import { loadAppConfigFromEnv } from "./config/index.js";
import { createFileLogger } from "./logger/index.js";
import type { ListagemPhaseResult } from "./orchestrator/index.js";
import { createRunId, runContribuinteFlow } from "./orchestrator/index.js";
import { registerProcessErrorHandlers } from "./util/process-error-handlers.js";

dotenv.config();
registerProcessErrorHandlers("nfse_rpa_cli");

function parseArgs(argv: string[]): { headless: boolean } {
  const headless = argv.includes("--headless");
  return { headless };
}

function printFase(nome: string, m: ListagemPhaseResult): void {
  console.log(`[nfse-rpa] ${nome} — linhas: ${m.linhasListadas} páginas: ${m.paginasProcessadas}`);
  if (m.downloadDir) {
    console.log(`[nfse-rpa] ${nome} — armazenamento XML: ${m.downloadDir}`);
  }
  console.log(
    `[nfse-rpa] ${nome} — XML: baixados=${m.xmlBaixados} pulados=${m.xmlPulados} falhas=${m.xmlFalhas}`,
  );
  console.log(
    `[nfse-rpa] ${nome} — situação (linhas com link XML): ativas=${m.notasAtivas} canceladas=${m.notasCanceladas}`,
  );
}

async function main(): Promise<void> {
  const { headless } = parseArgs(process.argv.slice(2));
  const config = loadAppConfigFromEnv();
  if (!config.credentials) {
    console.error(
      "[nfse-rpa] Defina NFSE_USER e NFSE_PASSWORD no .env para usar a CLI, ou chame a API POST /api/v1/contribuinte/execucao.",
    );
    process.exitCode = 1;
    return;
  }
  const runId = createRunId({ timeZone: config.runIdTimeZone });
  const log = createFileLogger(config, runId);

  try {
    const result = await runContribuinteFlow(config, log, headless, runId);
    await log.close();
    process.exitCode = result.exitCode;
    if (!result.ok && result.errorMessage) {
      console.error(`[nfse-rpa] Falha: ${result.errorMessage}`);
    }
    printFase("Emitidas", result.emitidas);
    if (result.recebidas) {
      printFase("Recebidas", result.recebidas);
    }
    if (result.screenshotPath) {
      console.log(`[nfse-rpa] Screenshot (emitidas): ${result.screenshotPath}`);
    }
    if (result.screenshotPathRecebidas) {
      console.log(`[nfse-rpa] Screenshot (recebidas): ${result.screenshotPathRecebidas}`);
    }
    console.log(`[nfse-rpa] Log: ${log.logFilePath}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    log.error("CLI abortada", { message: msg });
    await log.close();
    console.error(`[nfse-rpa] ${msg}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`[nfse-rpa] ${msg}`);
  process.exitCode = 1;
});

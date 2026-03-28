import path from "node:path";
import type { AppPaths, EmitidasConfig, NotasListagemPhase } from "../config/index.js";

export function resolveListagemRelativeParts(
  listagem: EmitidasConfig,
  runId: string,
  phase: NotasListagemPhase,
): string[] {
  if (listagem.downloadSubdirMode === "none") {
    return [phase];
  }
  if (listagem.downloadSubdirMode === "period") {
    const safe = `${listagem.dataInicioValor.replace(/\//g, "-")}_${listagem.dataFimValor.replace(/\//g, "-")}`;
    return [safe, phase];
  }
  return [runId, phase];
}

export function resolveListagemDownloadDir(
  paths: AppPaths,
  listagem: EmitidasConfig,
  runId: string,
  phase: NotasListagemPhase,
): string {
  return path.join(paths.downloads, ...resolveListagemRelativeParts(listagem, runId, phase));
}

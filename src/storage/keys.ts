import type { EmitidasConfig, NotasListagemPhase } from "../config/index.js";
import { resolveListagemRelativeParts } from "./layout.js";
import { normalizeStoragePrefix } from "./prefix.js";

export { normalizeStoragePrefix } from "./prefix.js";

export function buildXmlObjectKey(
  prefix: string,
  listagem: EmitidasConfig,
  runId: string,
  phase: NotasListagemPhase,
  id: string,
): string {
  const parts = [...resolveListagemRelativeParts(listagem, runId, phase), `${id}.xml`];
  const norm = normalizeStoragePrefix(prefix);
  if (!norm) return parts.join("/");
  return `${norm}/${parts.join("/")}`;
}

export function buildLogObjectKey(prefix: string, runId: string): string {
  const norm = normalizeStoragePrefix(prefix);
  const tail = `logs/${runId}.log`;
  return norm ? `${norm}/${tail}` : tail;
}

export function buildScreenshotObjectKey(prefix: string, fileName: string): string {
  const norm = normalizeStoragePrefix(prefix);
  const tail = `screenshots/${fileName}`;
  return norm ? `${norm}/${tail}` : tail;
}

/** URI da “pasta” lógica dos XMLs da fase (para logs e API). */
export function buildXmlFolderUri(
  bucket: string,
  prefix: string,
  listagem: EmitidasConfig,
  runId: string,
  phase: NotasListagemPhase,
): string {
  const norm = normalizeStoragePrefix(prefix);
  const seg = resolveListagemRelativeParts(listagem, runId, phase).join("/");
  if (norm) {
    return `s3://${bucket}/${norm}/${seg}/`;
  }
  return `s3://${bucket}/${seg}/`;
}

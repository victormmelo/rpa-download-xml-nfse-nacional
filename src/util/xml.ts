import fs from "node:fs";

export function stripBom(s: string): string {
  if (s.charCodeAt(0) === 0xfeff) return s.slice(1);
  return s;
}

export function isPlausibleXml(body: string): boolean {
  const t = stripBom(body.trimStart());
  if (t.startsWith("<?xml")) return true;
  if (/^<!DOCTYPE\s+html/i.test(t)) return false;
  return t.startsWith("<") && t.length > 50;
}

export function existingFileValid(filePath: string): boolean {
  if (!fs.existsSync(filePath)) return false;
  const st = fs.statSync(filePath);
  if (st.size < 50) return false;
  const fd = fs.openSync(filePath, "r");
  try {
    const buf = Buffer.alloc(Math.min(st.size, 256));
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    return isPlausibleXml(buf.subarray(0, n).toString("utf8"));
  } finally {
    fs.closeSync(fd);
  }
}

const CSTAT_TAG_RE = /<cStat\b[^>]*>[\s\S]*?<\/cStat>/gi;

/**
 * Substitui todas as ocorrências de `<cStat>…</cStat>` por `<cStat>200</cStat>`.
 * Usado quando a listagem do portal indica NFS-e cancelada e o XML precisa refletir o código acordado com o consumidor.
 */
export function applyCstatCancelada(xml: string): { out: string; matchCount: number } {
  let matchCount = 0;
  const out = xml.replace(CSTAT_TAG_RE, () => {
    matchCount += 1;
    return "<cStat>200</cStat>";
  });
  return { out, matchCount };
}

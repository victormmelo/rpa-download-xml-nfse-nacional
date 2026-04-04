import { randomBytes } from "node:crypto";

export const DEFAULT_RUN_ID_TIMEZONE = "America/Sao_Paulo";

export interface CreateRunIdOptions {
  jobId?: string;
  /** IANA time zone (ex.: America/Sao_Paulo). */
  timeZone?: string;
}

function pad2(s: string): string {
  return s.length >= 2 ? s : s.padStart(2, "0");
}

function collectParts(d: Date, timeZone: string, withMs: boolean): Record<string, string> {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    ...(withMs ? { fractionalSecondDigits: 3 as const } : {}),
  });
  const m: Record<string, string> = {};
  for (const p of dtf.formatToParts(d)) {
    if (p.type !== "literal") m[p.type] = p.value;
  }
  return m;
}

/** `YYYY-MM-DD-HHMMSS` no fuso indicado (paths / runId). */
export function formatRunStampBr(now: Date, timeZone: string): string {
  const m = collectParts(now, timeZone, false);
  const y = m.year ?? "0000";
  const mo = pad2(m.month ?? "01");
  const da = pad2(m.day ?? "01");
  const h = pad2(m.hour ?? "00");
  const mi = pad2(m.minute ?? "00");
  const s = pad2(m.second ?? "00");
  return `${y}-${mo}-${da}-${h}${mi}${s}`;
}

/**
 * Carimbo para artefactos do fluxo (screenshots): data/hora no fuso + ms, só dígitos e hífens.
 */
export function createFlowArtifactStamp(timeZone: string): string {
  const m = collectParts(new Date(), timeZone, true);
  const y = m.year ?? "0000";
  const mo = pad2(m.month ?? "01");
  const da = pad2(m.day ?? "01");
  const h = pad2(m.hour ?? "00");
  const mi = pad2(m.minute ?? "00");
  const s = pad2(m.second ?? "00");
  const raw = m.fractionalSecond ?? "000";
  const frac = raw.replace(/^\./, "").padStart(3, "0").slice(0, 3);
  return `${y}-${mo}-${da}-${h}${mi}${s}-${frac}`;
}

export function createRunId(opts?: CreateRunIdOptions): string {
  const timeZone = opts?.timeZone ?? DEFAULT_RUN_ID_TIMEZONE;
  const stamp = formatRunStampBr(new Date(), timeZone);
  let suffix: string;
  if (opts?.jobId) {
    const hex = opts.jobId.replace(/-/g, "").toLowerCase();
    suffix = hex.length >= 8 ? hex.slice(0, 8) : randomBytes(3).toString("hex");
  } else {
    suffix = randomBytes(3).toString("hex");
  }
  return `run-${stamp}-${suffix}`;
}

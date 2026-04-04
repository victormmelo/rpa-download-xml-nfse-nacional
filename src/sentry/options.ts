import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Integration } from "@sentry/core";
import { createRedactionCallbacks } from "./redaction.js";

const dir = dirname(fileURLToPath(import.meta.url));

function readPackageVersion(): string {
  try {
    const raw = readFileSync(join(dir, "../../package.json"), "utf8");
    return (JSON.parse(raw) as { version?: string }).version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

export interface BuildSentryOptionsArgs {
  serviceName: string;
  extraIntegrations: Integration[];
}

export function buildSentryInitOptions(args: BuildSentryOptionsArgs) {
  const dsn = process.env.SENTRY_DSN?.trim();
  if (!dsn) {
    return null;
  }

  const environment =
    process.env.SENTRY_ENVIRONMENT?.trim() ||
    process.env.NODE_ENV ||
    "development";

  const release =
    process.env.SENTRY_RELEASE?.trim() ||
    `nfse-nacional-rpa@${readPackageVersion()}`;

  let tracesSampleRate: number;
  const rawRate = process.env.SENTRY_TRACES_SAMPLE_RATE?.trim();
  if (rawRate !== undefined && rawRate !== "") {
    const n = Number(rawRate);
    tracesSampleRate = Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1;
  } else if (process.env.NODE_ENV === "production") {
    tracesSampleRate = 0.1;
  } else {
    tracesSampleRate = 1;
  }

  const { beforeSend, beforeSendTransaction, beforeSendLog } =
    createRedactionCallbacks();

  return {
    dsn,
    environment,
    release,
    sendDefaultPii: false,
    tracesSampleRate,
    enableLogs: true,
    integrations: args.extraIntegrations,
    initialScope: {
      tags: { "service.name": args.serviceName },
    },
    beforeSend,
    beforeSendTransaction,
    beforeSendLog,
  };
}

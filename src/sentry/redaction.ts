import type { ErrorEvent, Log, TransactionEvent } from "@sentry/core";

const REDACTED = "[Filtered]";

/** Chaves e padrões alinhados a docs/observability-sentry-standard.md §9 */
const SENSITIVE_KEY_RE =
  /password|senha|secret|token|cookie|authorization|nfse_job_encryption|api[_-]?key|webhooksecret|dsn|ciphertext|nonce|private[_-]?key|access[_-]?token|refresh[_-]?token|payloadtag|webhooksecrettag|payloadciphertext/i;

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_RE.test(key);
}

function scrubUnknown(value: unknown, depth: number): unknown {
  if (depth <= 0) return REDACTED;
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    if (value.length > 4000) return `${value.slice(0, 200)}…[truncated]`;
    return value;
  }
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((v) => scrubUnknown(v, depth - 1));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (isSensitiveKey(k)) {
      out[k] = REDACTED;
    } else {
      out[k] = scrubUnknown(v, depth - 1);
    }
  }
  return out;
}

function scrubRecord(
  obj: Record<string, unknown> | undefined,
  depth: number,
): Record<string, unknown> | undefined {
  if (!obj) return obj;
  return scrubUnknown(obj, depth) as Record<string, unknown>;
}

function scrubErrorEvent(event: ErrorEvent): ErrorEvent {
  if (event.extra) {
    event.extra = scrubRecord(event.extra as Record<string, unknown>, 6) as ErrorEvent["extra"];
  }
  if (event.contexts) {
    event.contexts = scrubRecord(event.contexts as Record<string, unknown>, 6) as ErrorEvent["contexts"];
  }
  if (event.request?.data) {
    const d = event.request.data;
    if (typeof d === "object" && d !== null) {
      event.request.data = scrubUnknown(d, 4) as typeof event.request.data;
    }
  }
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs.map((b) => ({
      ...b,
      data: b.data
        ? (scrubUnknown(b.data, 4) as Record<string, unknown>)
        : b.data,
    }));
  }
  return event;
}

function scrubTransactionEvent(event: TransactionEvent): TransactionEvent {
  if (event.contexts) {
    event.contexts = scrubRecord(event.contexts as Record<string, unknown>, 6) as TransactionEvent["contexts"];
  }
  return event;
}

function scrubLog(log: Log): Log {
  if (log.attributes) {
    log.attributes = scrubRecord(log.attributes, 5) as Log["attributes"];
  }
  return log;
}

export function createRedactionCallbacks(): {
  beforeSend: (event: ErrorEvent) => ErrorEvent | null;
  beforeSendTransaction: (event: TransactionEvent) => TransactionEvent | null;
  beforeSendLog: (log: Log) => Log | null;
} {
  return {
    beforeSend(event) {
      try {
        return scrubErrorEvent(event);
      } catch {
        return event;
      }
    },
    beforeSendTransaction(event) {
      try {
        return scrubTransactionEvent(event);
      } catch {
        return event;
      }
    },
    beforeSendLog(log) {
      if (log.level === "trace" && process.env.NODE_ENV === "production") {
        return null;
      }
      try {
        return scrubLog(log);
      } catch {
        return log;
      }
    },
  };
}

import { Redis } from "ioredis";

function readConnectTimeoutMs(): number {
  const n = Number(process.env.REDIS_CONNECT_TIMEOUT_MS ?? "20000");
  return Number.isFinite(n) && n > 0 ? n : 20000;
}

/** 4 = IPv4 primeiro (útil se AAAA falhar e der ETIMEDOUT). Vazio = padrão do sistema. */
function readFamily(): number | undefined {
  const raw = process.env.REDIS_FAMILY?.trim();
  if (!raw) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return n;
}

/**
 * Prefixo das chaves BullMQ no Redis (`{prefix}:{queue}:...`).
 * Se ausente ou vazio, o BullMQ usa o padrão `bull`.
 */
export function readBullmqPrefix(): string | undefined {
  const v = process.env.BULLMQ_PREFIX?.trim();
  return v || undefined;
}

/** Opções parciais para `Queue` / `Worker` quando `BULLMQ_PREFIX` está definido. */
export function bullmqPrefixOptions(): { prefix?: string } {
  const prefix = readBullmqPrefix();
  return prefix ? { prefix } : {};
}

/**
 * Conexão Redis para BullMQ. Use `REDIS_URL` (ex.: `rediss://` com TLS no provedor gerenciado)
 * ou `BULLMQ_REDIS_*` quando não houver URL única.
 */
export function createRedisConnection(): Redis {
  const connectTimeout = readConnectTimeoutMs();
  const family = readFamily();
  const common = {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    connectTimeout,
    ...(family !== undefined ? { family } : {}),
  } as const;

  const url = process.env.REDIS_URL?.trim();
  if (url) {
    const useTls = url.startsWith("rediss://");
    return new Redis(url, {
      ...common,
      ...(useTls ? { tls: {} } : {}),
    });
  }

  const host = process.env.BULLMQ_REDIS_HOST ?? "127.0.0.1";
  const port = Number(process.env.BULLMQ_REDIS_PORT ?? "6379");
  const username = process.env.BULLMQ_REDIS_USERNAME || undefined;
  const password = process.env.BULLMQ_REDIS_PASSWORD || undefined;
  const tls = process.env.BULLMQ_REDIS_TLS === "true" ? {} : undefined;

  return new Redis({
    host,
    port,
    username,
    password,
    tls,
    ...common,
  });
}

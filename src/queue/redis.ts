import { Redis } from "ioredis";

/**
 * Conexão Redis para BullMQ. Use `REDIS_URL` (ex.: `rediss://` com TLS no provedor gerenciado)
 * ou `BULLMQ_REDIS_*` quando não houver URL única.
 */
export function createRedisConnection(): Redis {
  const url = process.env.REDIS_URL?.trim();
  if (url) {
    const useTls = url.startsWith("rediss://");
    return new Redis(url, {
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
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
    maxRetriesPerRequest: null,
  });
}

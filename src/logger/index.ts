import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import type { AppConfig } from "../config/index.js";
import { buildLogObjectKey } from "../storage/keys.js";
import { putObjectUtf8 } from "../storage/s3-ops.js";
import { createS3Client } from "../storage/s3-client.js";

export type LogLevel = "debug" | "info" | "warn" | "error";

function padLevel(level: LogLevel): string {
  return level.toUpperCase().padEnd(5);
}

function tsLocal(): string {
  return new Date().toISOString().replace("T", " ").slice(0, 19);
}

export interface Logger {
  debug(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
  /** Caminho local ou URI `s3://...` do log desta execução. */
  readonly logFilePath: string;
  close(): Promise<void>;
}

/**
 * Logger que escreve em arquivo por execução. Com storage S3, grava em tmp e envia no `close()`.
 * Não registrar segredos (senha, cookies).
 */
export function createFileLogger(config: AppConfig, runId: string): Logger {
  const { storage } = config;

  if (storage.mode === "local") {
    const logDir = config.paths.logs;
    fs.mkdirSync(logDir, { recursive: true });
    const logFilePath = path.join(logDir, `${runId}.log`);
    const stream = fs.createWriteStream(logFilePath, { flags: "a" });

    const write = (level: LogLevel, message: string, meta?: Record<string, unknown>) => {
      let line = `[${tsLocal()}] ${padLevel(level)} ${message}`;
      if (meta && Object.keys(meta).length > 0) {
        line += ` ${JSON.stringify(meta)}`;
      }
      line += "\n";
      stream.write(line);
    };

    return {
      logFilePath,
      debug: (m, meta) => write("debug", m, meta),
      info: (m, meta) => write("info", m, meta),
      warn: (m, meta) => write("warn", m, meta),
      error: (m, meta) => write("error", m, meta),
      close: () =>
        new Promise((resolve, reject) => {
          stream.end((err?: Error | null) => (err ? reject(err) : resolve()));
        }),
    };
  }

  const { bucket, prefix } = storage.s3!;
  const region = storage.s3Region!;
  const key = buildLogObjectKey(prefix, runId);
  const logFilePath = `s3://${bucket}/${key}`;
  const tmpDir = path.join(os.tmpdir(), "nfse-rpa-staging", runId, "logs");
  fs.mkdirSync(tmpDir, { recursive: true });
  const tmpPath = path.join(tmpDir, `${runId}.log`);
  const stream = fs.createWriteStream(tmpPath, { flags: "a" });
  const client = createS3Client(region);

  const write = (level: LogLevel, message: string, meta?: Record<string, unknown>) => {
    let line = `[${tsLocal()}] ${padLevel(level)} ${message}`;
    if (meta && Object.keys(meta).length > 0) {
      line += ` ${JSON.stringify(meta)}`;
    }
    line += "\n";
    stream.write(line);
  };

  return {
    logFilePath,
    debug: (m, meta) => write("debug", m, meta),
    info: (m, meta) => write("info", m, meta),
    warn: (m, meta) => write("warn", m, meta),
    error: (m, meta) => write("error", m, meta),
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        stream.end((err?: Error | null) => (err ? reject(err) : resolve()));
      });
      const body = await fs.promises.readFile(tmpPath, "utf8");
      await putObjectUtf8(client, bucket, key, body, "text/plain; charset=utf-8");
      await fs.promises.unlink(tmpPath).catch(() => {
        /* ignore */
      });
    },
  };
}

import "dotenv/config";
import "./sentry/instrument-api.js";
import * as Sentry from "@sentry/node";
import cors from "@fastify/cors";
import Fastify from "fastify";
import swagger from "@fastify/swagger";
import { runMigrations } from "./db/run-migrations.js";
import {
  isValidPortalDate,
  loadAppConfigFromEnv,
  withRunParams,
} from "./config/index.js";
import { createFileLogger } from "./logger/index.js";
import { randomUUID } from "node:crypto";
import { flowResultSchema, httpError500Schema } from "./openapi/schemas.js";
import { registerApiKeyAuth } from "./plugins/api-key-auth.js";
import { registerGlobalErrorHandler } from "./plugins/global-error-handler.js";
import { registerContribuinteAsyncRoutes } from "./routes/contribuinte-async.js";
import { createRunId, runContribuinteFlow } from "./orchestrator/index.js";
import { closeContribuinteQueue } from "./queue/contribuinte-queue.js";
import { closePool } from "./db/client.js";
import { registerProcessErrorHandlers } from "./util/process-error-handlers.js";

registerProcessErrorHandlers("nfse_rpa_api");

const PORT = Number(process.env.PORT ?? "3000");
const HOST = process.env.HOST ?? "0.0.0.0";
const HANDLER_TIMEOUT_MS = Number(
  process.env.NFSE_API_HANDLER_TIMEOUT_MS ?? String(45 * 60 * 1000),
);
const OPENAPI_SERVER_URL =
  process.env.OPENAPI_SERVER_URL ?? `http://127.0.0.1:${PORT}`;

async function buildApp() {
  const baseConfig = loadAppConfigFromEnv();

  const app = Fastify({
    logger: {
      level: process.env.LOG_LEVEL ?? "info",
      serializers: {
        req(request) {
          return {
            method: request.method,
            url: request.url,
            correlationId: request.headers["x-correlation-id"],
          };
        },
      },
    },
    requestTimeout: 0,
    connectionTimeout: 0,
    handlerTimeout: HANDLER_TIMEOUT_MS,
    genReqId: (req) => {
      const h = req.headers["x-correlation-id"];
      if (typeof h === "string" && h.trim()) return h.trim();
      return randomUUID();
    },
  });

  registerApiKeyAuth(app);
  registerGlobalErrorHandler(app);

  await app.register(swagger, {
    openapi: {
      openapi: "3.0.3",
      info: {
        title: "NFSe Nacional RPA",
        description:
          "Execução síncrona (`POST /api/v1/contribuinte/execucao`) e assíncrona (`POST /api/v1/contribuinte/execucoes` → **202** + polling em `GET .../execucoes/:jobId` e/ou webhook). Credenciais no modo assíncrono ficam cifradas no PostgreSQL até o worker executar. Fila: BullMQ + Redis gerenciado (variáveis `REDIS_URL` ou `BULLMQ_REDIS_*`).",
        version: "0.2.0",
      },
      servers: [{ url: OPENAPI_SERVER_URL }],
      tags: [
        { name: "contribuinte", description: "Fluxo contribuinte (síncrono)" },
        { name: "jobs", description: "Jobs assíncronos (fila + PostgreSQL)" },
      ],
    },
  });

  if (process.env.NODE_ENV === "development") {
    await app.register(cors, { origin: true });
  }

  app.post(
    "/api/v1/contribuinte/execucao",
    {
      schema: {
        tags: ["contribuinte"],
        summary: "Executar coleta (emitidas e, se configurado, recebidas) — síncrono",
        description:
          "Datas no formato **DD/MM/AAAA** (igual ao portal). A execução é síncrona: o cliente HTTP deve usar timeout compatível com `NFSE_API_HANDLER_TIMEOUT_MS` (padrão 45 min). Para não manter a conexão aberta, use `POST /api/v1/contribuinte/execucoes`.",
        body: {
          type: "object",
          required: ["usuario", "senha", "periodoInicial", "periodoFinal"],
          properties: {
            usuario: {
              type: "string",
              minLength: 1,
              description: "CPF/CNPJ (inscrição) do contribuinte",
            },
            senha: { type: "string", minLength: 1 },
            periodoInicial: {
              type: "string",
              pattern: "^\\d{2}/\\d{2}/\\d{4}$",
              description: "Data inicial DD/MM/AAAA",
            },
            periodoFinal: {
              type: "string",
              pattern: "^\\d{2}/\\d{2}/\\d{4}$",
              description: "Data final DD/MM/AAAA",
            },
            headless: {
              type: "boolean",
              default: true,
              description: "Se false, abre janela do Chromium",
            },
          },
        },
        response: {
          200: {
            description:
              "Resultado da execução (sucesso ou falha lógica do fluxo)",
            ...flowResultSchema,
          },
          400: {
            description: "Validação adicional (ex.: data inválida no calendário)",
            type: "object",
            properties: {
              statusCode: { type: "integer" },
              error: { type: "string" },
              message: { type: "string" },
            },
          },
          500: httpError500Schema,
        },
      },
    },
    async (request, reply) => {
      const body = request.body as {
        usuario: string;
        senha: string;
        periodoInicial: string;
        periodoFinal: string;
        headless?: boolean;
      };

      if (
        !isValidPortalDate(body.periodoInicial) ||
        !isValidPortalDate(body.periodoFinal)
      ) {
        return reply.status(400).send({
          statusCode: 400,
          error: "Bad Request",
          message:
            "periodoInicial e periodoFinal devem ser datas DD/MM/AAAA válidas.",
        });
      }

      const runId = createRunId({ timeZone: baseConfig.runIdTimeZone });
      const log = createFileLogger(baseConfig, runId);
      const config = withRunParams(baseConfig, {
        usuario: body.usuario,
        senha: body.senha,
        periodoInicial: body.periodoInicial,
        periodoFinal: body.periodoFinal,
      });
      const headless = body.headless !== false;

      request.log.info(
        { runId, correlationId: request.headers["x-correlation-id"] },
        "sync_exec_started",
      );

      try {
        const result = await Sentry.startSpan(
          {
            name: "api.contribuinte.execucao",
            op: "http.handler",
            attributes: {
              correlation_id: request.id,
              run_id: runId,
            },
          },
          () => runContribuinteFlow(config, log, headless, runId),
        );
        return reply.status(200).send(result);
      } finally {
        await log.close();
      }
    },
  );

  await registerContribuinteAsyncRoutes(app);

  if (process.env.NODE_ENV === "development") {
    const { default: scalar } = await import("@scalar/fastify-api-reference");
    await app.register(scalar, {
      routePrefix: "/docs",
      logLevel: "silent",
    });
  }

  return app;
}

async function main(): Promise<void> {
  await runMigrations();
  const app = await buildApp();

  const shutdown = async () => {
    await closeContribuinteQueue();
    await app.close();
    await closePool();
    process.exit(0);
  };
  const onShutdownSignal = () => {
    void shutdown().catch((err) => {
      app.log.error({ err }, "shutdown_failed");
      process.exit(1);
    });
  };
  process.on("SIGINT", onShutdownSignal);
  process.on("SIGTERM", onShutdownSignal);

  try {
    await app.listen({ port: PORT, host: HOST });
  } catch (e) {
    const code =
      e && typeof e === "object" && "code" in e
        ? (e as NodeJS.ErrnoException).code
        : undefined;
    if (code === "EADDRINUSE") {
      console.error(
        `[nfse-rpa] A porta ${PORT} já está em uso.\n` +
          `  • Suba em outra porta: PORT=3001 npm run dev\n` +
          `  • Ou veja o processo: ss -tlnp | grep :${PORT}  (ou lsof -i :${PORT})`,
      );
      await closePool();
      process.exitCode = 1;
      return;
    }
    throw e;
  }
  app.log.info(`Listening on http://${HOST}:${PORT}`);
  if (process.env.NODE_ENV === "development") {
    app.log.info(`Scalar: http://${HOST}:${PORT}/docs`);
  }
}

main().catch(async (err) => {
  console.error(err);
  if (Sentry.isEnabled()) {
    Sentry.captureException(err instanceof Error ? err : new Error(String(err)), {
      tags: { error_class: "configuration_error" },
    });
    await Sentry.close(2000);
  }
  try {
    await closeContribuinteQueue();
  } catch {
    /* ignore */
  }
  await closePool().catch(() => undefined);
  process.exitCode = 1;
});

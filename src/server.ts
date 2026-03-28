import "dotenv/config";
import cors from "@fastify/cors";
import Fastify from "fastify";
import swagger from "@fastify/swagger";
import {
  isValidPortalDate,
  loadAppConfigFromEnv,
  withRunParams,
} from "./config/index.js";
import { createFileLogger } from "./logger/index.js";
import { createRunId, runContribuinteFlow } from "./orchestrator/index.js";

const PORT = Number(process.env.PORT ?? "3000");
const HOST = process.env.HOST ?? "0.0.0.0";
const HANDLER_TIMEOUT_MS = Number(
  process.env.NFSE_API_HANDLER_TIMEOUT_MS ?? String(45 * 60 * 1000),
);
const OPENAPI_SERVER_URL =
  process.env.OPENAPI_SERVER_URL ?? `http://127.0.0.1:${PORT}`;

const listagemPhaseSchema = {
  type: "object",
  properties: {
    linhasListadas: { type: "integer" },
    paginasProcessadas: { type: "integer" },
    xmlBaixados: { type: "integer" },
    xmlPulados: { type: "integer" },
    xmlFalhas: { type: "integer" },
    downloadDir: {
      type: "string",
      description:
        "Pasta local dos XMLs ou URI s3://bucket/prefix/.../ conforme NFSE_STORAGE_BACKEND.",
    },
  },
  required: [
    "linhasListadas",
    "paginasProcessadas",
    "xmlBaixados",
    "xmlPulados",
    "xmlFalhas",
  ],
} as const;

const flowResultSchema = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    runId: { type: "string" },
    screenshotPath: {
      type: "string",
      description: "Caminho local .png ou s3://... quando storage S3.",
    },
    screenshotPathRecebidas: {
      type: "string",
      description: "Caminho local .png ou s3://... quando storage S3.",
    },
    exitCode: { type: "integer" },
    errorMessage: { type: "string" },
    emitidas: listagemPhaseSchema,
    recebidas: listagemPhaseSchema,
  },
  required: ["ok", "runId", "exitCode", "emitidas"],
} as const;

async function buildApp() {
  const baseConfig = loadAppConfigFromEnv();

  const app = Fastify({
    logger: true,
    requestTimeout: 0,
    connectionTimeout: 0,
    handlerTimeout: HANDLER_TIMEOUT_MS,
  });

  await app.register(swagger, {
    openapi: {
      openapi: "3.0.3",
      info: {
        title: "NFSe Nacional RPA",
        description:
          "Execução síncrona do fluxo Playwright (login, notas emitidas/recebidas, download de XML). Credenciais e período vêm no corpo da requisição.",
        version: "0.1.0",
      },
      servers: [{ url: OPENAPI_SERVER_URL }],
      tags: [{ name: "contribuinte", description: "Fluxo contribuinte" }],
    },
  });

  // Scalar em localhost vs 127.0.0.1 são origens diferentes; o browser envia preflight OPTIONS.
  if (process.env.NODE_ENV === "development") {
    await app.register(cors, { origin: true });
  }

  app.post(
    "/api/v1/contribuinte/execucao",
    {
      schema: {
        tags: ["contribuinte"],
        summary: "Executar coleta (emitidas e, se configurado, recebidas)",
        description:
          "Datas no formato **DD/MM/AAAA** (igual ao portal). A execução é síncrona: o cliente HTTP deve usar timeout compatível com `NFSE_API_HANDLER_TIMEOUT_MS` (padrão 45 min).",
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
            description: "Resultado da execução (sucesso ou falha lógica do fluxo)",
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

      const runId = createRunId();
      const log = createFileLogger(baseConfig, runId);
      const config = withRunParams(baseConfig, {
        usuario: body.usuario,
        senha: body.senha,
        periodoInicial: body.periodoInicial,
        periodoFinal: body.periodoFinal,
      });
      const headless = body.headless !== false;

      try {
        const result = await runContribuinteFlow(config, log, headless, runId);
        return reply.status(200).send(result);
      } finally {
        await log.close();
      }
    },
  );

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
  const app = await buildApp();
  try {
    await app.listen({ port: PORT, host: HOST });
  } catch (e) {
    const code = e && typeof e === "object" && "code" in e ? (e as NodeJS.ErrnoException).code : undefined;
    if (code === "EADDRINUSE") {
      console.error(
        `[nfse-rpa] A porta ${PORT} já está em uso.\n` +
          `  • Suba em outra porta: PORT=3001 npm run dev\n` +
          `  • Ou veja o processo: ss -tlnp | grep :${PORT}  (ou lsof -i :${PORT})`,
      );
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

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

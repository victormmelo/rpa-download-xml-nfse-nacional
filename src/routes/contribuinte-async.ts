import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import * as Sentry from "@sentry/node";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { isValidPortalDate } from "../config/index.js";
import {
  createJob,
  deleteJobById,
  findJobById,
  findJobByIdempotencyKey,
  markJobCancelled,
} from "../jobs/repository.js";
import { flowResultSchema, httpError500Schema } from "../openapi/schemas.js";
import { enqueueContribuinteJob, removeQueuedContribuinteJob } from "../queue/contribuinte-queue.js";
import { encryptJson, encryptUtf8, type JobPayloadPlain } from "../security/payload-crypto.js";

const execucaoBodyProps = {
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
} as const;

function jobStatusResponseSchema() {
  return {
    type: "object",
    properties: {
      jobId: { type: "string", format: "uuid" },
      status: {
        type: "string",
        enum: ["queued", "running", "succeeded", "failed", "cancelled"],
      },
      runId: { type: "string" },
      createdAt: { type: "string", format: "date-time" },
      updatedAt: { type: "string", format: "date-time" },
      startedAt: { type: "string", format: "date-time" },
      finishedAt: { type: "string", format: "date-time" },
      result: flowResultSchema,
      errorMessage: { type: "string" },
      errorCode: {
        type: "string",
        description:
          "Ex.: FLOW_ERROR (fluxo RPA com ok=false), STALE_RUNNING (execução órfã), ou código infra opcional.",
      },
    },
    required: ["jobId", "status", "createdAt", "updatedAt"],
  } as const;
}

function toPublicJob(row: Awaited<ReturnType<typeof findJobById>>) {
  if (!row) return null;
  return {
    jobId: row.id,
    status: row.status,
    runId: row.runId ?? undefined,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    startedAt: row.startedAt?.toISOString(),
    finishedAt: row.finishedAt?.toISOString(),
    result: row.resultJson as Record<string, unknown> | undefined,
    errorMessage: row.errorMessage ?? undefined,
    errorCode: row.errorCode ?? undefined,
  };
}

/**
 * POST síncrono de compatibilidade: mesmo contrato que `/execucao`, mas com prefixo alternativo opcional.
 * Mantido apenas se necessário; o plano usa `/execucao` no server principal.
 * (Este módulo concentra rotas assíncronas.)
 */
export async function registerContribuinteAsyncRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/api/v1/contribuinte/execucoes",
    {
      schema: {
        tags: ["jobs"],
        summary: "Enfileirar coleta assíncrona",
        description:
          "Cria um job, persiste o payload cifrado no PostgreSQL e enfileira apenas o `jobId` no Redis (BullMQ). Resposta **202** com `jobId`. Consulte `GET /api/v1/contribuinte/execucoes/:jobId` (polling) ou configure `webhookUrl` para notificação ao concluir. Headers opcionais: `X-Idempotency-Key`, `X-Correlation-Id`.",
        body: {
          type: "object",
          required: ["usuario", "senha", "periodoInicial", "periodoFinal"],
          properties: {
            ...execucaoBodyProps,
            webhookUrl: {
              type: "string",
              format: "uri",
              description:
                "URL para POST ao finalizar (sucesso, falha de fluxo FLOW_ERROR ou falha infra).",
            },
            webhookSecret: {
              type: "string",
              description:
                "Segredo para HMAC-SHA256 do corpo no header `x-nfse-signature: sha256=<hex>`. Cifrado em repouso.",
            },
            idempotencyKey: {
              type: "string",
              minLength: 1,
              description: "Opcional; se repetido, devolve o mesmo job (header `X-Idempotency-Key` também aceito).",
            },
          },
        },
        response: {
          202: {
            description: "Job aceito (ou idempotência: mesmo job)",
            type: "object",
            properties: {
              jobId: { type: "string", format: "uuid" },
              status: {
                type: "string",
                enum: ["queued", "running", "succeeded", "failed", "cancelled"],
              },
            },
            required: ["jobId", "status"],
          },
          400: {
            type: "object",
            properties: {
              statusCode: { type: "integer" },
              error: { type: "string" },
              message: { type: "string" },
            },
          },
          409: {
            description: "Chave de idempotência já usada com corpo diferente (não aplicado nesta v1).",
            type: "object",
          },
          503: {
            description: "Redis / fila indisponível ao enfileirar",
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
    async (request: FastifyRequest, reply: FastifyReply) => {
      const body = request.body as {
        usuario: string;
        senha: string;
        periodoInicial: string;
        periodoFinal: string;
        headless?: boolean;
        webhookUrl?: string;
        webhookSecret?: string;
        idempotencyKey?: string;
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

      const headerIdem = request.headers["x-idempotency-key"];
      const idempotencyKey =
        (typeof headerIdem === "string" && headerIdem.trim()) ||
        body.idempotencyKey?.trim() ||
        undefined;

      if (idempotencyKey) {
        const existing = await findJobByIdempotencyKey(idempotencyKey);
        if (existing) {
          return reply.status(202).send({
            jobId: existing.id,
            status: existing.status,
          });
        }
      }

      const correlationRaw = request.headers["x-correlation-id"];
      const correlationId =
        typeof correlationRaw === "string" && correlationRaw.trim()
          ? correlationRaw.trim()
          : undefined;

      const plain: JobPayloadPlain = {
        usuario: body.usuario,
        senha: body.senha,
        periodoInicial: body.periodoInicial,
        periodoFinal: body.periodoFinal,
        headless: body.headless !== false,
      };
      const enc = encryptJson(plain);

      let webhookSecretEnc: ReturnType<typeof encryptUtf8> | undefined;
      if (body.webhookSecret?.length) {
        webhookSecretEnc = encryptUtf8(body.webhookSecret);
      }

      const jobId = randomUUID();
      const maxAttempts = Math.max(1, Number(process.env.NFSE_JOB_MAX_ATTEMPTS ?? "3"));

      return Sentry.startSpan(
        {
          name: "api.contribuinte.job_enqueue",
          op: "http.handler",
          attributes: {
            correlation_id: request.id,
            job_id: jobId,
          },
        },
        async () => {
          try {
            await createJob({
              id: jobId,
              idempotencyKey,
              correlationId,
              payloadCiphertext: enc.ciphertext,
              payloadNonce: enc.nonce,
              payloadTag: enc.tag,
              webhookUrl: body.webhookUrl?.trim() || undefined,
              webhookSecretCiphertext: webhookSecretEnc?.ciphertext,
              webhookSecretNonce: webhookSecretEnc?.nonce,
              webhookSecretTag: webhookSecretEnc?.tag,
              maxAttempts,
              bullmqJobId: jobId,
            });
          } catch (e) {
            if (
              e instanceof Prisma.PrismaClientKnownRequestError &&
              e.code === "P2002"
            ) {
              const again = idempotencyKey
                ? await findJobByIdempotencyKey(idempotencyKey)
                : undefined;
              if (again) {
                return reply.status(202).send({
                  jobId: again.id,
                  status: again.status,
                });
              }
            }
            throw e;
          }

          try {
            const traceData = Sentry.getTraceData();
            await enqueueContribuinteJob(jobId, {
              sentryTrace: traceData["sentry-trace"],
              baggage: traceData.baggage,
            });
          } catch (err) {
            await deleteJobById(jobId);
            request.log.error(
              { jobId, err },
              "Falha ao enfileirar job (Redis indisponível ou rejeitou o comando)",
            );
            return reply.status(503).send({
              statusCode: 503,
              error: "Service Unavailable",
              message:
                "Não foi possível enfileirar o job. Verifique REDIS_URL / BullMQ e tente novamente.",
            });
          }

          request.log.info(
            { jobId, correlationId, idempotencyKey },
            "Job enfileirado",
          );

          return reply.status(202).send({ jobId, status: "queued" as const });
        },
      );
    },
  );

  app.get(
    "/api/v1/contribuinte/execucoes/:jobId",
    {
      schema: {
        tags: ["jobs"],
        summary: "Consultar status e resultado do job",
        description:
          "Em `failed`, use `errorMessage` e `errorCode`. `result` pode conter o `FlowResult` parcial (ex.: screenshot) quando `errorCode` é FLOW_ERROR.",
        params: {
          type: "object",
          required: ["jobId"],
          properties: { jobId: { type: "string", format: "uuid" } },
        },
        response: {
          200: jobStatusResponseSchema(),
          404: {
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
      const { jobId } = request.params as { jobId: string };
      const row = await findJobById(jobId);
      if (!row) {
        return reply.status(404).send({
          statusCode: 404,
          error: "Not Found",
          message: "Job não encontrado.",
        });
      }
      const pub = toPublicJob(row);
      return reply.send(pub);
    },
  );

  app.post(
    "/api/v1/contribuinte/execucoes/:jobId/cancel",
    {
      schema: {
        tags: ["jobs"],
        summary: "Cancelar job enfileirado (não running)",
        description:
          "Remove o job da fila BullMQ se ainda estiver `waiting`/`delayed` e marca `cancelled` no banco. Execuções em andamento não são interrompidas.",
        params: {
          type: "object",
          required: ["jobId"],
          properties: { jobId: { type: "string", format: "uuid" } },
        },
        response: {
          200: {
            type: "object",
            properties: {
              jobId: { type: "string" },
              status: { type: "string", enum: ["cancelled"] },
            },
          },
          400: {
            type: "object",
            properties: {
              statusCode: { type: "integer" },
              message: { type: "string" },
            },
          },
          404: {
            type: "object",
            properties: {
              statusCode: { type: "integer" },
              error: { type: "string" },
              message: { type: "string" },
            },
          },
          409: {
            type: "object",
            properties: {
              statusCode: { type: "integer" },
              message: { type: "string" },
            },
          },
          500: httpError500Schema,
        },
      },
    },
    async (request, reply) => {
      const { jobId } = request.params as { jobId: string };
      const row = await findJobById(jobId);
      if (!row) {
        return reply.status(404).send({
          statusCode: 404,
          error: "Not Found",
          message: "Job não encontrado.",
        });
      }
      if (row.status !== "queued") {
        return reply.status(409).send({
          statusCode: 409,
          message:
            "Somente jobs em fila (`queued`) podem ser cancelados. Jobs em execução não são interrompidos.",
        });
      }
      const removed = await removeQueuedContribuinteJob(jobId);
      if (!removed) {
        return reply.status(409).send({
          statusCode: 409,
          message:
            "Job não está mais aguardando na fila Redis (pode ter iniciado execução).",
        });
      }
      await markJobCancelled(jobId);
      request.log.info({ jobId }, "Job cancelado");
      return reply.send({ jobId, status: "cancelled" as const });
    },
  );
}

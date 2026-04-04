import { Prisma } from "@prisma/client";
import * as Sentry from "@sentry/node";
import type { FastifyError, FastifyInstance, FastifyRequest } from "fastify";

const isProd = process.env.NODE_ENV === "production";

function prismaKnownToHttp(err: Prisma.PrismaClientKnownRequestError): {
  status: number;
  message: string;
  code: string;
} {
  const c = err.code;
  if (c === "P1001" || c === "P1017") {
    return {
      status: 503,
      message: "Banco de dados indisponível.",
      code: `prisma_${c}`,
    };
  }
  if (c === "P2024") {
    return {
      status: 503,
      message: "Tempo esgotado ao consultar o banco de dados.",
      code: `prisma_${c}`,
    };
  }
  return {
    status: 500,
    message: isProd ? "Erro ao acessar o banco de dados." : err.message,
    code: `prisma_${c}`,
  };
}

function captureIfServerError(
  error: unknown,
  request: FastifyRequest,
  statusCode: number,
  errorClass: string,
): void {
  if (statusCode < 500 || !Sentry.isEnabled()) return;
  const err = error instanceof Error ? error : new Error(String(error));
  Sentry.captureException(err, {
    tags: { error_class: errorClass },
    extra: {
      correlation_id: request.id,
      http_status: statusCode,
    },
  });
}

function httpErrorLabel(statusCode: number): string {
  if (statusCode === 400) return "Bad Request";
  if (statusCode === 401) return "Unauthorized";
  if (statusCode === 404) return "Not Found";
  if (statusCode === 409) return "Conflict";
  if (statusCode === 503) return "Service Unavailable";
  if (statusCode >= 500) return "Internal Server Error";
  return "Error";
}

export function registerGlobalErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      const { status, message, code } = prismaKnownToHttp(error);
      const level = status >= 500 ? "error" : "warn";
      request.log[level]({ err: error, reqId: request.id }, "prisma_request_error");
      captureIfServerError(error, request, status, "technical_error");
      return reply.status(status).send({
        statusCode: status,
        error: httpErrorLabel(status),
        message,
        requestId: request.id,
        code,
      });
    }

    if (error instanceof Prisma.PrismaClientInitializationError) {
      request.log.error({ err: error, reqId: request.id }, "prisma_init_error");
      captureIfServerError(error, request, 503, "technical_error");
      return reply.status(503).send({
        statusCode: 503,
        error: "Service Unavailable",
        message: isProd ? "Banco de dados indisponível." : error.message,
        requestId: request.id,
        code: "prisma_initialization",
      });
    }

    const fErr = error as FastifyError;
    const statusCode =
      typeof fErr.statusCode === "number" && fErr.statusCode >= 400
        ? fErr.statusCode
        : 500;

    if (statusCode >= 500) {
      request.log.error({ err: error, reqId: request.id }, "request_failed");
      captureIfServerError(error, request, statusCode, "technical_error");
    } else {
      request.log.warn({ err: error, reqId: request.id }, "request_client_error");
    }

    const message =
      statusCode >= 500 && isProd
        ? "Ocorreu um erro interno. Tente novamente mais tarde."
        : (fErr.message ?? "Internal Server Error");

    const body: Record<string, unknown> = {
      statusCode,
      error: httpErrorLabel(statusCode),
      message,
      requestId: request.id,
    };

    const fx = error as FastifyError & {
      validation?: unknown;
      validationContext?: string;
    };
    if (fx.code) {
      body.code = fx.code;
    }
    if (fx.validation !== undefined) {
      body.validation = fx.validation;
    }
    if (fx.validationContext !== undefined) {
      body.validationContext = fx.validationContext;
    }

    return reply.status(statusCode).send(body);
  });
}

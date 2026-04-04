import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

function parseApiKeys(): string[] {
  return (process.env.NFSE_API_KEYS ?? "")
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
}

function isDocsPath(url: string): boolean {
  const path = url.split("?")[0] ?? "";
  return path.startsWith("/docs") || path.startsWith("/documentation");
}

export function registerApiKeyAuth(app: FastifyInstance): void {
  app.addHook(
    "preHandler",
    async (request: FastifyRequest, reply: FastifyReply) => {
      if (isDocsPath(request.url)) return;

      const required = process.env.NFSE_API_KEY_REQUIRED === "true";
      const keys = parseApiKeys();
      const authEnabled = required || keys.length > 0;
      if (!authEnabled) return;

      if (keys.length === 0) {
        return reply.status(503).send({
          statusCode: 503,
          error: "Service Unavailable",
          message:
            "Autenticação exigida (NFSE_API_KEY_REQUIRED ou NFSE_API_KEYS) mas nenhuma chave foi configurada.",
        });
      }

      const auth = request.headers.authorization;
      const token =
        typeof auth === "string" && auth.startsWith("Bearer ")
          ? auth.slice(7).trim()
          : undefined;
      if (!token || !keys.includes(token)) {
        return reply.status(401).send({
          statusCode: 401,
          error: "Unauthorized",
          message: "Token inválido ou ausente. Use Authorization: Bearer <chave>.",
        });
      }
    },
  );
}

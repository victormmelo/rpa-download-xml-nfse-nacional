/** Fragmentos JSON Schema reutilizados no OpenAPI (síncrono + assíncrono). */

/** Resposta JSON padrão para 500 (handler global em `registerGlobalErrorHandler`). */
export const httpError500Schema = {
  description:
    "Erro interno ou falha não prevista. Em produção a mensagem é genérica; use `requestId` para correlacionar com logs.",
  type: "object",
  properties: {
    statusCode: { type: "integer" },
    error: { type: "string" },
    message: { type: "string" },
    requestId: { type: "string" },
    code: {
      type: "string",
      description: "Opcional; ex.: código Prisma (`prisma_P20xx`).",
    },
  },
  required: ["statusCode", "error", "message", "requestId"],
} as const;

export const listagemPhaseSchema = {
  type: "object",
  properties: {
    linhasListadas: { type: "integer" },
    paginasProcessadas: { type: "integer" },
    xmlBaixados: { type: "integer" },
    xmlPulados: { type: "integer" },
    xmlFalhas: { type: "integer" },
    notasAtivas: {
      type: "integer",
      description:
        "Contagem de linhas com link de download válido classificadas como ativas (sem o seletor de cancelada).",
    },
    notasCanceladas: {
      type: "integer",
      description:
        "Contagem de linhas com link válido onde o portal indica NFS-e cancelada; o XML gravado pode ter <cStat>200</cStat>.",
    },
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
    "notasAtivas",
    "notasCanceladas",
  ],
} as const;

export const flowResultSchema = {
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

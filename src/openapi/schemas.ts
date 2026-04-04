/** Fragmentos JSON Schema reutilizados no OpenAPI (síncrono + assíncrono). */

export const listagemPhaseSchema = {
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

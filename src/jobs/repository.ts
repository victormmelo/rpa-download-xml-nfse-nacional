import { Prisma } from "@prisma/client";
import type { FlowResult } from "../orchestrator/index.js";
import { getPrisma } from "../db/client.js";

export type { JobStatus, NfseJob } from "@prisma/client";
/** Alias legível para linhas de job (ex.: worker / webhook). */
export type NfseJobRow = import("@prisma/client").NfseJob;

export interface CreateJobInput {
  id: string;
  idempotencyKey?: string;
  correlationId?: string;
  payloadCiphertext: string;
  payloadNonce: string;
  payloadTag: string;
  webhookUrl?: string;
  webhookSecretCiphertext?: string;
  webhookSecretNonce?: string;
  webhookSecretTag?: string;
  maxAttempts: number;
  bullmqJobId: string;
}

export async function createJob(input: CreateJobInput): Promise<NfseJobRow> {
  const prisma = getPrisma();
  return prisma.nfseJob.create({
    data: {
      id: input.id,
      status: "queued",
      idempotencyKey: input.idempotencyKey ?? null,
      correlationId: input.correlationId ?? null,
      payloadCiphertext: input.payloadCiphertext,
      payloadNonce: input.payloadNonce,
      payloadTag: input.payloadTag,
      webhookUrl: input.webhookUrl ?? null,
      webhookSecretCiphertext: input.webhookSecretCiphertext ?? null,
      webhookSecretNonce: input.webhookSecretNonce ?? null,
      webhookSecretTag: input.webhookSecretTag ?? null,
      maxAttempts: input.maxAttempts,
      bullmqJobId: input.bullmqJobId,
    },
  });
}

export async function deleteJobById(id: string): Promise<void> {
  const prisma = getPrisma();
  await prisma.nfseJob.deleteMany({ where: { id } });
}

export async function findJobById(id: string): Promise<NfseJobRow | undefined> {
  const prisma = getPrisma();
  const row = await prisma.nfseJob.findUnique({ where: { id } });
  return row ?? undefined;
}

export async function findJobByIdempotencyKey(
  key: string,
): Promise<NfseJobRow | undefined> {
  const prisma = getPrisma();
  const row = await prisma.nfseJob.findUnique({
    where: { idempotencyKey: key },
  });
  return row ?? undefined;
}

/**
 * Assume o job para execução: `queued` ou `running` (retry BullMQ após falha transitória).
 * Não altera `succeeded`, `failed` ou `cancelled`.
 */
export async function claimJob(id: string, runId: string): Promise<boolean> {
  const prisma = getPrisma();
  const res = await prisma.nfseJob.updateMany({
    where: {
      id,
      status: { in: ["queued", "running"] },
    },
    data: {
      status: "running",
      runId,
      startedAt: new Date(),
      updatedAt: new Date(),
    },
  });
  return res.count > 0;
}

export async function markJobSucceeded(
  id: string,
  result: FlowResult,
): Promise<void> {
  const prisma = getPrisma();
  await prisma.nfseJob.update({
    where: { id },
    data: {
      status: "succeeded",
      resultJson: result as unknown as Prisma.InputJsonValue,
      finishedAt: new Date(),
      errorMessage: null,
      errorCode: null,
      payloadCiphertext: null,
      payloadNonce: null,
      payloadTag: null,
      webhookSecretCiphertext: null,
      webhookSecretNonce: null,
      webhookSecretTag: null,
      credentialsClearedAt: new Date(),
    },
  });
}

export async function markJobFailedInfra(
  id: string,
  message: string,
  code?: string,
): Promise<void> {
  const prisma = getPrisma();
  await prisma.nfseJob.update({
    where: { id },
    data: {
      status: "failed",
      errorMessage: message,
      errorCode: code ?? null,
      finishedAt: new Date(),
      payloadCiphertext: null,
      payloadNonce: null,
      payloadTag: null,
      webhookSecretCiphertext: null,
      webhookSecretNonce: null,
      webhookSecretTag: null,
      credentialsClearedAt: new Date(),
    },
  });
}

/** Fluxo terminou com `FlowResult.ok === false` (erro de negócio/RPA capturado no orchestrator). */
export async function markJobFailedFlow(id: string, result: FlowResult): Promise<void> {
  const prisma = getPrisma();
  const message =
    result.errorMessage?.trim() || "Fluxo RPA concluído sem sucesso.";
  await prisma.nfseJob.update({
    where: { id },
    data: {
      status: "failed",
      errorMessage: message,
      errorCode: "FLOW_ERROR",
      finishedAt: new Date(),
      resultJson: result as unknown as Prisma.InputJsonValue,
      payloadCiphertext: null,
      payloadNonce: null,
      payloadTag: null,
      webhookSecretCiphertext: null,
      webhookSecretNonce: null,
      webhookSecretTag: null,
      credentialsClearedAt: new Date(),
    },
  });
}

export async function markJobCancelled(id: string): Promise<void> {
  const prisma = getPrisma();
  await prisma.nfseJob.update({
    where: { id },
    data: {
      status: "cancelled",
      finishedAt: new Date(),
      payloadCiphertext: null,
      payloadNonce: null,
      payloadTag: null,
      webhookSecretCiphertext: null,
      webhookSecretNonce: null,
      webhookSecretTag: null,
      credentialsClearedAt: new Date(),
    },
  });
}

export async function incrementAttemptCount(id: string): Promise<void> {
  const prisma = getPrisma();
  await prisma.nfseJob.update({
    where: { id },
    data: {
      attemptCount: { increment: 1 },
    },
  });
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Remove jobs finalizados mais antigos que `retentionDays` (credenciais já limpas). */
export async function purgeFinishedJobsOlderThan(retentionDays: number): Promise<number> {
  if (retentionDays <= 0) return 0;
  const prisma = getPrisma();
  const cutoff = new Date(Date.now() - retentionDays * DAY_MS);
  const res = await prisma.nfseJob.deleteMany({
    where: {
      finishedAt: { lt: cutoff },
      status: { in: ["succeeded", "failed", "cancelled"] },
    },
  });
  return res.count;
}

const STALE_RUNNING_MESSAGE =
  "Job ficou em execução além do tempo máximo esperado (possível queda do worker ou inconsistência).";

/**
 * Marca jobs `running` com `startedAt` anterior a `maxAgeMs` como `failed`.
 * `maxAgeMs <= 0` não altera nada (use para desativar o sweeper).
 */
export async function failStaleRunningJobs(maxAgeMs: number): Promise<number> {
  if (maxAgeMs <= 0) return 0;
  const prisma = getPrisma();
  const cutoff = new Date(Date.now() - maxAgeMs);
  const res = await prisma.nfseJob.updateMany({
    where: {
      status: "running",
      startedAt: { lt: cutoff },
    },
    data: {
      status: "failed",
      errorMessage: STALE_RUNNING_MESSAGE,
      errorCode: "STALE_RUNNING",
      finishedAt: new Date(),
      payloadCiphertext: null,
      payloadNonce: null,
      payloadTag: null,
      webhookSecretCiphertext: null,
      webhookSecretNonce: null,
      webhookSecretTag: null,
      credentialsClearedAt: new Date(),
    },
  });
  return res.count;
}

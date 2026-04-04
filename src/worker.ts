import "dotenv/config";
import { Worker } from "bullmq";
import { closePool } from "./db/client.js";
import { runMigrations } from "./db/run-migrations.js";
import {
  claimJob,
  findJobById,
  incrementAttemptCount,
  markJobFailedInfra,
  markJobSucceeded,
  purgeFinishedJobsOlderThan,
  type NfseJobRow,
} from "./jobs/repository.js";
import { createFileLogger } from "./logger/index.js";
import { createRunId, runContribuinteFlow } from "./orchestrator/index.js";
import {
  CONTRIBUINTE_QUEUE_NAME,
  type ContribuinteJobPayload,
} from "./queue/contribuinte-queue.js";
import { bullmqPrefixOptions, createRedisConnection } from "./queue/redis.js";
import { loadAppConfigFromEnv, withRunParams } from "./config/index.js";
import {
  decryptJson,
  decryptUtf8,
  type JobPayloadPlain,
} from "./security/payload-crypto.js";
import { deliverWebhook } from "./webhook/deliver.js";

function readWebhookSecret(row: NfseJobRow): string | undefined {
  if (
    !row.webhookSecretCiphertext ||
    !row.webhookSecretNonce ||
    !row.webhookSecretTag
  ) {
    return undefined;
  }
  return decryptUtf8({
    ciphertext: row.webhookSecretCiphertext,
    nonce: row.webhookSecretNonce,
    tag: row.webhookSecretTag,
  });
}

function logLine(meta: Record<string, unknown>, msg: string): void {
  console.log(
    JSON.stringify({ msg, ts: new Date().toISOString(), ...meta }),
  );
}

async function maybePurge(): Promise<void> {
  const days = Number(process.env.NFSE_JOB_RETENTION_DAYS ?? "0");
  if (!Number.isFinite(days) || days <= 0) return;
  const n = await purgeFinishedJobsOlderThan(days);
  if (n > 0) logLine({ purgedJobs: n }, "purge_old_jobs");
}

async function main(): Promise<void> {
  await runMigrations();

  const concurrency = Math.max(
    1,
    Number(process.env.NFSE_WORKER_CONCURRENCY ?? "1"),
  );
  const connection = createRedisConnection();
  const baseConfig = loadAppConfigFromEnv();

  await maybePurge();
  const purgeInterval = setInterval(() => {
    void maybePurge();
  }, 24 * 60 * 60 * 1000);

  const worker = new Worker<ContribuinteJobPayload>(
    CONTRIBUINTE_QUEUE_NAME,
    async (job) => {
      const jobId = job.data.jobId;
      const row = await findJobById(jobId);
      if (!row) {
        logLine({ jobId }, "job_not_found_skip");
        return;
      }
      if (
        row.status === "succeeded" ||
        row.status === "failed" ||
        row.status === "cancelled"
      ) {
        logLine({ jobId, status: row.status }, "job_terminal_skip");
        return;
      }

      const runId = createRunId({
        jobId,
        timeZone: baseConfig.runIdTimeZone,
      });
      const claimed = await claimJob(jobId, runId);
      if (!claimed) {
        const snap = await findJobById(jobId);
        if (
          snap?.status === "cancelled" ||
          snap?.status === "succeeded" ||
          snap?.status === "failed"
        ) {
          logLine({ jobId, status: snap.status }, "claim_skipped_terminal");
          return;
        }
        logLine({ jobId, status: snap?.status }, "claim_failed_retry");
        throw new Error("Não foi possível assumir o job; retentativa.");
      }

      await incrementAttemptCount(jobId);
      const updated = await findJobById(jobId);
      const maxAttempts = updated?.maxAttempts ?? 3;

      const cipher =
        row.payloadCiphertext && row.payloadNonce && row.payloadTag
          ? {
              ciphertext: row.payloadCiphertext,
              nonce: row.payloadNonce,
              tag: row.payloadTag,
            }
          : null;
      if (!cipher) {
        await markJobFailedInfra(jobId, "Payload do job ausente ou já removido.");
        return;
      }

      let plain: JobPayloadPlain;
      try {
        plain = decryptJson<JobPayloadPlain>(cipher);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        await markJobFailedInfra(jobId, `Falha ao decriptar payload: ${msg}`);
        return;
      }

      const webhookSecret = readWebhookSecret(row);
      const log = createFileLogger(baseConfig, runId);

      try {
        const config = withRunParams(baseConfig, {
          usuario: plain.usuario,
          senha: plain.senha,
          periodoInicial: plain.periodoInicial,
          periodoFinal: plain.periodoFinal,
        });
        const result = await runContribuinteFlow(
          config,
          log,
          plain.headless !== false,
          runId,
        );

        await markJobSucceeded(jobId, result);
        logLine(
          {
            jobId,
            runId,
            correlationId: row.correlationId,
            ok: result.ok,
          },
          "job_succeeded",
        );

        if (row.webhookUrl) {
          await deliverWebhook(row.webhookUrl, webhookSecret, {
            jobId,
            status: "succeeded",
            runId,
            result,
          });
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        const after = await findJobById(jobId);
        const attempts = after?.attemptCount ?? 0;
        if (attempts >= maxAttempts) {
          await markJobFailedInfra(jobId, msg);
          logLine(
            {
              jobId,
              runId,
              correlationId: row.correlationId,
              attempts,
              maxAttempts,
            },
            "job_failed_final",
          );
          if (row.webhookUrl) {
            await deliverWebhook(row.webhookUrl, webhookSecret, {
              jobId,
              status: "failed",
              runId,
              errorMessage: msg,
            });
          }
          return;
        }
        logLine(
          { jobId, runId, attempts, maxAttempts, err: msg },
          "job_failed_retry",
        );
        throw e;
      } finally {
        await log.close();
      }
    },
    { connection, concurrency, ...bullmqPrefixOptions() },
  );

  worker.on("failed", (j, err) => {
    logLine(
      { jobId: j?.data?.jobId, err: err instanceof Error ? err.message : String(err) },
      "worker_event_failed",
    );
  });

  const shutdown = async () => {
    clearInterval(purgeInterval);
    await worker.close();
    await connection.quit();
    await closePool();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  logLine({ concurrency }, "worker_started");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

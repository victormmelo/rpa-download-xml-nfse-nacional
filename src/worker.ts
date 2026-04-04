import "dotenv/config";
import "./sentry/instrument-worker.js";
import * as Sentry from "@sentry/node";
import { Worker } from "bullmq";
import { closePool } from "./db/client.js";
import { runMigrations } from "./db/run-migrations.js";
import {
  claimJob,
  failStaleRunningJobs,
  findJobById,
  incrementAttemptCount,
  markJobFailedFlow,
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
import { registerProcessErrorHandlers } from "./util/process-error-handlers.js";

registerProcessErrorHandlers("nfse_rpa_worker");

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

/** Idade mínima (ms) de `running` para marcar como failed; 0 = sweeper desligado. */
function readStaleRunningMaxAgeMs(): number {
  const explicit = process.env.NFSE_STALE_RUNNING_MS;
  if (explicit !== undefined && explicit.trim() !== "") {
    const n = Number(explicit);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n;
  }
  const jobTimeout = Math.max(
    1000,
    Number(process.env.NFSE_JOB_TIMEOUT_MS ?? String(45 * 60 * 1000)),
  );
  const margin = Math.max(
    0,
    Number(process.env.NFSE_STALE_RUNNING_MARGIN_MS ?? String(30 * 60 * 1000)),
  );
  return jobTimeout + margin;
}

async function maybeFailStaleRunning(): Promise<void> {
  const maxAge = readStaleRunningMaxAgeMs();
  if (maxAge <= 0) return;
  const n = await failStaleRunningJobs(maxAge);
  if (n > 0) logLine({ staleFailedJobs: n }, "stale_running_jobs_failed");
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
  await maybeFailStaleRunning();
  const purgeInterval = setInterval(() => {
    void maybePurge().catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      logLine({ err: msg }, "purge_failed");
    });
  }, 24 * 60 * 60 * 1000);
  const staleRunningInterval = setInterval(() => {
    void maybeFailStaleRunning().catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      logLine({ err: msg }, "stale_running_sweep_failed");
    });
  }, 15 * 60 * 1000);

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

      const processWithSpan = async () => {
        const runId = createRunId({
          jobId,
          timeZone: baseConfig.runIdTimeZone,
        });
        Sentry.getActiveSpan()?.setAttribute("run_id", runId);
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

          if (!result.ok) {
            await markJobFailedFlow(jobId, result);
            logLine(
              {
                jobId,
                runId,
                correlationId: row.correlationId,
                errorCode: "FLOW_ERROR",
              },
              "job_failed_flow",
            );
            if (row.webhookUrl) {
              const errMsg =
                result.errorMessage?.trim() || "Fluxo RPA concluído sem sucesso.";
              await deliverWebhook(row.webhookUrl, webhookSecret, {
                jobId,
                status: "failed",
                runId,
                errorMessage: errMsg,
                result,
              });
            }
          } else {
            await markJobSucceeded(jobId, result);
            logLine(
              {
                jobId,
                runId,
                correlationId: row.correlationId,
                ok: true,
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
      };

      const traceIn = job.data.sentryTrace;
      const runTraced = () =>
        Sentry.startSpan(
          {
            name: "queue.contribuinte.process",
            op: "queue.task",
            attributes: { job_id: jobId },
          },
          () => processWithSpan(),
        );

      if (traceIn) {
        await Sentry.continueTrace(
          {
            sentryTrace: traceIn,
            baggage: job.data.baggage,
          },
          runTraced,
        );
      } else {
        await runTraced();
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
    clearInterval(staleRunningInterval);
    await worker.close();
    await connection.quit();
    await closePool();
    process.exit(0);
  };
  const onShutdownSignal = () => {
    void shutdown().catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      logLine({ err: msg }, "shutdown_failed");
      process.exit(1);
    });
  };
  process.on("SIGINT", onShutdownSignal);
  process.on("SIGTERM", onShutdownSignal);

  logLine({ concurrency }, "worker_started");
}

main().catch(async (err) => {
  console.error(err);
  if (Sentry.isEnabled()) {
    Sentry.captureException(err instanceof Error ? err : new Error(String(err)), {
      tags: { error_class: "configuration_error", process_context: "nfse_rpa_worker_main" },
    });
    await Sentry.close(2000);
  }
  process.exitCode = 1;
});

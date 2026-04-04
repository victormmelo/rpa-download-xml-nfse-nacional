-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('queued', 'running', 'succeeded', 'failed', 'cancelled');

-- CreateTable
CREATE TABLE "nfse_jobs" (
    "id" UUID NOT NULL,
    "status" "JobStatus" NOT NULL,
    "run_id" TEXT,
    "idempotency_key" TEXT,
    "correlation_id" TEXT,
    "payload_ciphertext" TEXT,
    "payload_nonce" TEXT,
    "payload_tag" TEXT,
    "webhook_url" TEXT,
    "webhook_secret_ciphertext" TEXT,
    "webhook_secret_nonce" TEXT,
    "webhook_secret_tag" TEXT,
    "result_json" JSONB,
    "error_message" TEXT,
    "error_code" TEXT,
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 3,
    "bullmq_job_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "started_at" TIMESTAMPTZ(6),
    "finished_at" TIMESTAMPTZ(6),
    "credentials_cleared_at" TIMESTAMPTZ(6),

    CONSTRAINT "nfse_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "nfse_jobs_idempotency_key_key" ON "nfse_jobs"("idempotency_key");

-- CreateIndex
CREATE INDEX "nfse_jobs_status_idx" ON "nfse_jobs"("status");

-- CreateIndex
CREATE INDEX "nfse_jobs_created_at_idx" ON "nfse_jobs"("created_at");

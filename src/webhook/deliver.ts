import crypto from "node:crypto";
import type { FlowResult } from "../orchestrator/index.js";
import type { JobStatus } from "../jobs/repository.js";

const SIGNATURE_HEADER = "x-nfse-signature";
const MAX_ATTEMPTS = 3;
const DELAYS_MS = [0, 2000, 5000];

export interface WebhookPayload {
  jobId: string;
  status: JobStatus;
  runId?: string;
  result?: FlowResult;
  errorMessage?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function signBody(secret: string, rawBody: string): string {
  const h = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  return `sha256=${h}`;
}

/**
 * Envia webhook com corpo JSON e assinatura HMAC-SHA256 no header `x-nfse-signature: sha256=<hex>`.
 */
export async function deliverWebhook(
  url: string,
  secret: string | undefined,
  payload: WebhookPayload,
): Promise<void> {
  const rawBody = JSON.stringify(payload);
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "user-agent": "nfse-nacional-rpa-webhook/1",
  };
  if (secret) {
    headers[SIGNATURE_HEADER] = signBody(secret, rawBody);
  }

  let lastErr: unknown;
  for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
    if (DELAYS_MS[i]) await sleep(DELAYS_MS[i]);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: rawBody,
      });
      if (res.ok) return;
      lastErr = new Error(`Webhook HTTP ${res.status}: ${await res.text()}`);
    } catch (e) {
      lastErr = e;
    }
  }
  const msg = lastErr instanceof Error ? lastErr.message : String(lastErr);
  console.error("[nfse-rpa] Webhook falhou após retentativas:", msg);
}

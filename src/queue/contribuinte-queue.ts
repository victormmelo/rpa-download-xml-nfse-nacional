import { Queue } from "bullmq";
import { bullmqPrefixOptions, createRedisConnection } from "./redis.js";

export const CONTRIBUINTE_QUEUE_NAME = "nfse-contribuinte";

export type ContribuinteJobPayload = {
  jobId: string;
  /** Propagação de trace Sentry (header `sentry-trace`). */
  sentryTrace?: string;
  baggage?: string;
};

export type ContribuinteTraceContext = {
  sentryTrace?: string;
  baggage?: string;
};

let queueInstance: Queue<ContribuinteJobPayload> | null = null;

function readDefaultJobOptions() {
  const attempts = Math.max(1, Number(process.env.NFSE_JOB_MAX_ATTEMPTS ?? "3"));
  const timeout = Math.max(
    1000,
    Number(process.env.NFSE_JOB_TIMEOUT_MS ?? String(45 * 60 * 1000)),
  );
  return {
    attempts,
    backoff: { type: "exponential" as const, delay: 5000 },
    removeOnComplete: { count: 1000 },
    removeOnFail: { count: 5000 },
    timeout,
  };
}

export function getContribuinteQueue(): Queue<ContribuinteJobPayload> {
  if (!queueInstance) {
    const connection = createRedisConnection();
    queueInstance = new Queue<ContribuinteJobPayload>(CONTRIBUINTE_QUEUE_NAME, {
      connection,
      defaultJobOptions: readDefaultJobOptions(),
      ...bullmqPrefixOptions(),
    });
  }
  return queueInstance;
}

export async function enqueueContribuinteJob(
  jobId: string,
  trace?: ContribuinteTraceContext,
): Promise<void> {
  const queue = getContribuinteQueue();
  const payload: ContribuinteJobPayload = {
    jobId,
    ...(trace?.sentryTrace ? { sentryTrace: trace.sentryTrace } : {}),
    ...(trace?.baggage ? { baggage: trace.baggage } : {}),
  };
  await queue.add("run", payload, { jobId });
}

export async function removeQueuedContribuinteJob(jobId: string): Promise<boolean> {
  const queue = getContribuinteQueue();
  const job = await queue.getJob(jobId);
  if (!job) return false;
  const state = await job.getState();
  if (state !== "waiting" && state !== "delayed") return false;
  await job.remove();
  return true;
}

export async function closeContribuinteQueue(): Promise<void> {
  if (queueInstance) {
    await queueInstance.close();
    queueInstance = null;
  }
}

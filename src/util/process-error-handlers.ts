import process from "node:process";
import * as Sentry from "@sentry/node";

function logProcessError(
  msg: string,
  context: string,
  err: unknown,
): void {
  const e = err instanceof Error ? err : new Error(String(err));
  console.error(
    JSON.stringify({
      msg,
      context,
      ts: new Date().toISOString(),
      message: e.message,
      stack: e.stack,
    }),
  );
}

function captureToSentry(context: string, err: unknown): void {
  if (!Sentry.isEnabled()) return;
  const error = err instanceof Error ? err : new Error(String(err));
  Sentry.captureException(error, {
    tags: { error_class: "technical_error", process_context: context },
  });
}

/** Registra listeners uma vez por processo (API, worker ou CLI). */
export function registerProcessErrorHandlers(context: string): void {
  process.on("unhandledRejection", (reason) => {
    logProcessError("unhandled_rejection", context, reason);
    captureToSentry(context, reason);
  });

  process.on("uncaughtException", (err) => {
    logProcessError("uncaught_exception", context, err);
    captureToSentry(context, err);
    process.exit(1);
  });
}

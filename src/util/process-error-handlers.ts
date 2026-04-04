import process from "node:process";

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

/** Registra listeners uma vez por processo (API, worker ou CLI). */
export function registerProcessErrorHandlers(context: string): void {
  process.on("unhandledRejection", (reason) => {
    logProcessError("unhandled_rejection", context, reason);
  });

  process.on("uncaughtException", (err) => {
    logProcessError("uncaught_exception", context, err);
    process.exit(1);
  });
}

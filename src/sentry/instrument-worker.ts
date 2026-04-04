import * as Sentry from "@sentry/node";
import { buildSentryInitOptions } from "./options.js";

const opts = buildSentryInitOptions({
  serviceName: "nfse-nacional-rpa-worker",
  extraIntegrations: [
    ...Sentry.getDefaultIntegrations({}),
    Sentry.consoleLoggingIntegration({
      levels: ["log", "warn", "error"],
    }),
  ],
});

if (opts) {
  Sentry.init(opts);
}

import * as Sentry from "@sentry/node";
import { buildSentryInitOptions } from "./options.js";

const opts = buildSentryInitOptions({
  serviceName: "nfse-nacional-rpa-api",
  extraIntegrations: [
    ...Sentry.getDefaultIntegrations({}),
    Sentry.fastifyIntegration({
      // Captura manual em global-error-handler com tags; evita duplicar com o canal de diagnóstico.
      shouldHandleError: () => false,
    }),
    Sentry.pinoIntegration(),
  ],
});

if (opts) {
  Sentry.init(opts);
}

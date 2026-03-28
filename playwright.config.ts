import { defineConfig } from "@playwright/test";

/**
 * Configuração do runner de testes (@playwright/test).
 * O fluxo principal do RPA usa a API programática em `src/browser`; esta config
 * alinha saídas de testes futuros com `artifacts/`.
 */
export default defineConfig({
  testDir: "./tests",
  outputDir: "./artifacts/playwright-output",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  use: {
    trace: "on-first-retry",
  },
  reporter: [["html", { outputFolder: "playwright-report" }]],
});

import fs from "node:fs";
import path from "node:path";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import type { AppConfig } from "../config/index.js";
import { buildScreenshotObjectKey } from "../storage/keys.js";
import { createS3Client } from "../storage/s3-client.js";

export interface BrowserSession {
  browser: Browser;
  context: BrowserContext;
  page: Page;
  close: () => Promise<void>;
}

export async function launchSession(
  config: AppConfig,
  headless: boolean,
): Promise<BrowserSession> {
  if (config.storage.mode === "local") {
    fs.mkdirSync(config.paths.downloads, { recursive: true });
  }

  const browser = await chromium.launch({ headless });
  const context = await browser.newContext({
    acceptDownloads: true,
    viewport: { width: 1280, height: 720 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(config.defaultTimeoutMs);
  page.setDefaultNavigationTimeout(config.navigationTimeoutMs);

  return {
    browser,
    context,
    page,
    close: async () => {
      await context.close();
      await browser.close();
    },
  };
}

/**
 * Captura tela: grava em disco (local) ou envia PNG ao S3. Retorna caminho absoluto ou `s3://...`.
 */
export async function saveScreenshot(
  page: Page,
  config: AppConfig,
  fileName: string,
): Promise<string> {
  if (config.storage.mode === "local") {
    const filePath = path.join(config.paths.screenshots, fileName);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    await page.screenshot({ path: filePath, fullPage: true });
    return filePath;
  }

  const { bucket, prefix } = config.storage.s3!;
  const region = config.storage.s3Region!;
  const key = buildScreenshotObjectKey(prefix, fileName);
  const buf = await page.screenshot({ fullPage: true, type: "png" });
  const client = createS3Client(region);
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: buf,
      ContentType: "image/png",
    }),
  );
  return `s3://${bucket}/${key}`;
}

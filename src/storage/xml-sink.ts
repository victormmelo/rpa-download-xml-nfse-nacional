import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import type { S3Client } from "@aws-sdk/client-s3";
import type { AppConfig, EmitidasConfig, NotasListagemPhase } from "../config/index.js";
import { existingFileValid } from "../util/xml.js";
import { buildXmlFolderUri, buildXmlObjectKey } from "./keys.js";
import { resolveListagemDownloadDir } from "./layout.js";
import {
  existsPlausibleXml,
  putObjectFromFile,
  putObjectUtf8,
  unlinkQuiet,
} from "./s3-ops.js";
import { createS3Client } from "./s3-client.js";

export interface XmlSink {
  /** Caminho local ou URI `s3://.../` da pasta dos XMLs da fase. */
  readonly storageLocation: string;
  shouldSkip(id: string): Promise<boolean>;
  writeFromString(id: string, utf8Body: string): Promise<void>;
  /** Destino do `download.saveAs` do Playwright. */
  pathForPlaywrightSave(id: string): string;
  /** Após saveAs: validar e, no S3, enviar objeto e remover staging. */
  afterPlaywrightSave(id: string): Promise<boolean>;
  ensureParentDirs(): void;
}

class LocalXmlSink implements XmlSink {
  readonly storageLocation: string;
  private readonly downloadDir: string;

  constructor(
    paths: AppConfig["paths"],
    private readonly listagem: EmitidasConfig,
    runId: string,
    phase: NotasListagemPhase,
  ) {
    this.downloadDir = resolveListagemDownloadDir(paths, listagem, runId, phase);
    this.storageLocation = this.downloadDir;
  }

  ensureParentDirs(): void {
    fs.mkdirSync(this.downloadDir, { recursive: true });
  }

  async shouldSkip(id: string): Promise<boolean> {
    if (this.listagem.xmlIfExists === "overwrite") return false;
    const filePath = path.join(this.downloadDir, `${id}.xml`);
    return existingFileValid(filePath);
  }

  async writeFromString(id: string, utf8Body: string): Promise<void> {
    const filePath = path.join(this.downloadDir, `${id}.xml`);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, utf8Body, "utf8");
  }

  pathForPlaywrightSave(id: string): string {
    return path.join(this.downloadDir, `${id}.xml`);
  }

  async afterPlaywrightSave(id: string): Promise<boolean> {
    return existingFileValid(path.join(this.downloadDir, `${id}.xml`));
  }
}

class S3XmlSink implements XmlSink {
  readonly storageLocation: string;
  private readonly stagingDir: string;
  private readonly prefix: string;

  constructor(
    private readonly client: S3Client,
    private readonly bucket: string,
    prefix: string,
    private readonly listagem: EmitidasConfig,
    private readonly runId: string,
    private readonly phase: NotasListagemPhase,
  ) {
    this.prefix = prefix;
    this.storageLocation = buildXmlFolderUri(bucket, prefix, listagem, runId, phase);
    this.stagingDir = path.join(os.tmpdir(), "nfse-rpa-staging", runId, phase);
  }

  ensureParentDirs(): void {
    fs.mkdirSync(this.stagingDir, { recursive: true });
  }

  async shouldSkip(id: string): Promise<boolean> {
    if (this.listagem.xmlIfExists === "overwrite") return false;
    const key = buildXmlObjectKey(this.prefix, this.listagem, this.runId, this.phase, id);
    return existsPlausibleXml(this.client, this.bucket, key);
  }

  async writeFromString(id: string, utf8Body: string): Promise<void> {
    const key = buildXmlObjectKey(this.prefix, this.listagem, this.runId, this.phase, id);
    await putObjectUtf8(this.client, this.bucket, key, utf8Body, "application/xml");
  }

  pathForPlaywrightSave(id: string): string {
    return path.join(this.stagingDir, `${id}.xml`);
  }

  async afterPlaywrightSave(id: string): Promise<boolean> {
    const filePath = path.join(this.stagingDir, `${id}.xml`);
    if (!existingFileValid(filePath)) return false;
    const key = buildXmlObjectKey(this.prefix, this.listagem, this.runId, this.phase, id);
    await putObjectFromFile(this.client, this.bucket, key, filePath, "application/xml");
    await unlinkQuiet(filePath);
    return true;
  }
}

export function createXmlSink(
  config: AppConfig,
  listagem: EmitidasConfig,
  runId: string,
  phase: NotasListagemPhase,
): XmlSink {
  if (config.storage.mode === "local") {
    return new LocalXmlSink(config.paths, listagem, runId, phase);
  }
  const { bucket, prefix } = config.storage.s3!;
  const region = config.storage.s3Region!;
  const client = createS3Client(region);
  return new S3XmlSink(client, bucket, prefix, listagem, runId, phase);
}

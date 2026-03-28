import fs from "node:fs/promises";
import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  type S3Client,
} from "@aws-sdk/client-s3";
import { isPlausibleXml } from "../util/xml.js";

function isS3NotFound(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const o = e as { name?: string; $metadata?: { httpStatusCode?: number } };
  if (o.$metadata?.httpStatusCode === 404) return true;
  return o.name === "NotFound" || o.name === "NoSuchKey";
}

export async function putObjectUtf8(
  client: S3Client,
  bucket: string,
  key: string,
  body: string,
  contentType: string,
): Promise<void> {
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
    }),
  );
}

export async function putObjectFromFile(
  client: S3Client,
  bucket: string,
  key: string,
  filePath: string,
  contentType: string,
): Promise<void> {
  const body = await fs.readFile(filePath);
  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
    }),
  );
}

export async function existsPlausibleXml(
  client: S3Client,
  bucket: string,
  key: string,
): Promise<boolean> {
  try {
    const head = await client.send(
      new HeadObjectCommand({ Bucket: bucket, Key: key }),
    );
    const len = head.ContentLength ?? 0;
    if (len < 50) return false;
  } catch (e: unknown) {
    if (isS3NotFound(e)) return false;
    throw e;
  }

  try {
    const get = await client.send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: key,
        Range: "bytes=0-255",
      }),
    );
    const body = await get.Body?.transformToString("utf-8");
    if (!body) return false;
    return isPlausibleXml(body);
  } catch (e: unknown) {
    if (isS3NotFound(e)) return false;
    throw e;
  }
}

export async function unlinkQuiet(filePath: string): Promise<void> {
  try {
    await fs.unlink(filePath);
  } catch {
    /* ignore */
  }
}

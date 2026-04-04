import crypto from "node:crypto";

const ALGO = "aes-256-gcm";
const IV_LENGTH = 12;
const KEY_LENGTH = 32;
const AUTH_TAG_LENGTH = 16;

function parseKey(): Buffer {
  const raw = process.env.NFSE_JOB_ENCRYPTION_KEY;
  if (!raw?.trim()) {
    throw new Error("NFSE_JOB_ENCRYPTION_KEY não definido (32 bytes em base64 ou 64 hex).");
  }
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  const fromB64 = Buffer.from(trimmed, "base64");
  if (fromB64.length === KEY_LENGTH) {
    return fromB64;
  }
  throw new Error(
    "NFSE_JOB_ENCRYPTION_KEY inválido: use 32 bytes em base64 ou 64 caracteres hexadecimais.",
  );
}

export interface EncryptedBlob {
  ciphertext: string;
  nonce: string;
  tag: string;
}

export interface JobPayloadPlain {
  usuario: string;
  senha: string;
  periodoInicial: string;
  periodoFinal: string;
  headless: boolean;
}

export function encryptJson(payload: unknown): EncryptedBlob {
  const key = parseKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGO, key, iv, { authTagLength: AUTH_TAG_LENGTH });
  const plain = JSON.stringify(payload);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    nonce: iv.toString("base64"),
    ciphertext: enc.toString("base64"),
    tag: tag.toString("base64"),
  };
}

export function decryptJson<T>(blob: EncryptedBlob): T {
  const key = parseKey();
  const iv = Buffer.from(blob.nonce, "base64");
  const decipher = crypto.createDecipheriv(ALGO, key, iv, { authTagLength: AUTH_TAG_LENGTH });
  decipher.setAuthTag(Buffer.from(blob.tag, "base64"));
  const dec = Buffer.concat([
    decipher.update(Buffer.from(blob.ciphertext, "base64")),
    decipher.final(),
  ]);
  return JSON.parse(dec.toString("utf8")) as T;
}

export function encryptUtf8(plain: string): EncryptedBlob {
  return encryptJson({ _: plain });
}

export function decryptUtf8(blob: EncryptedBlob): string {
  const o = decryptJson<{ _: string }>(blob);
  return o._;
}

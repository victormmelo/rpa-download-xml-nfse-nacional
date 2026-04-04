import { execSync } from "node:child_process";

/**
 * Aplica migrações pendentes (`prisma migrate deploy`).
 * Requer o CLI `prisma` disponível (incluído nas dependências do projeto).
 */
export async function runMigrations(): Promise<void> {
  await Promise.resolve();
  execSync("npx prisma migrate deploy", {
    stdio: "inherit",
    cwd: process.cwd(),
    env: process.env,
  });
}

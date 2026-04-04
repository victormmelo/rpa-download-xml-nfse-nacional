import "dotenv/config";
import { closePool } from "./client.js";
import { runMigrations } from "./run-migrations.js";

async function main(): Promise<void> {
  await runMigrations();
  await closePool();
}

main().catch((err) => {
  console.error("[nfse-rpa] Migração falhou:", err);
  process.exitCode = 1;
});

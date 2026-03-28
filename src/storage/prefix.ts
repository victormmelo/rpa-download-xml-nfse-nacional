export function normalizeStoragePrefix(p: string | undefined): string {
  return (p ?? "").replace(/^\/+|\/+$/g, "").trim();
}

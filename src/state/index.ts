import type { StateFile } from "./types.js";

/**
 * Stub: carregar `data/state.json` quando o módulo de persistência for implementado.
 */
export function loadState(_dataPath: string): StateFile | null {
  return null;
}

/**
 * Stub: persistir estado com escrita atômica (tmp + rename) em iteração futura.
 */
export async function saveState(_path: string, _state: StateFile): Promise<void> {
  /* intentionally empty */
}

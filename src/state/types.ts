/**
 * Modelo conceitual alinhado a docs/RPA-NFSE-ARQUITETURA.md (seção 6).
 * Persistência completa e escrita atômica entram em iterações seguintes.
 */

export type NoteDownloadStatus = "pending" | "downloaded" | "failed" | "skipped";

export type SearchStatus =
  | "queued"
  | "in_progress"
  | "completed"
  | "completed_empty"
  | "failed"
  | "partial";

export interface StateNote {
  searchId: string;
  noteKey: string;
  portalNoteId: string;
  invoiceNumber: string | null;
  accessKey: string | null;
  downloadStatus: NoteDownloadStatus;
  localPath: string | null;
  lastError: string | null;
  attemptCount: number;
  updatedAt: string;
}

export interface StateSearch {
  id: string;
  period: { start: string; end: string };
  startedAt: string;
  finishedAt: string | null;
  status: SearchStatus;
  runId: string;
  totalListed: number;
  notesFound: number;
  pagesProcessed: number;
  emptyPeriod: boolean;
  error: string | null;
}

export interface StateFile {
  version: 1;
  lastUpdated: string;
  searches: StateSearch[];
  notes: StateNote[];
}

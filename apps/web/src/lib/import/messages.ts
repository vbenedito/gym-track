import type { IngestResponse } from "@gym-track/contracts";
import type { ParseStats } from "@gym-track/healthkit-mapper";

/**
 * Messages between the import page and the import worker.
 * They carry counts and codes only, never XML text or health values.
 */

/** Why an import stopped. Each code has a translated message in `import.errors`. */
export const IMPORT_ERROR_CODES = [
  "parseFailed", // the file is not a readable Apple Health export
  "unauthorized", // 401: signed out
  "consentRequired", // 403: no consent, or request blocked
  "tooLarge", // 413
  "invalidData", // 400
  "rateLimited", // 429 after all retries
  "server", // 5xx after all retries
  "network", // no connection after all retries
  "unknown",
] as const;
export type ImportErrorCode = (typeof IMPORT_ERROR_CODES)[number];

export type ImportTotals = IngestResponse;
export type ImportStats = ParseStats;

export type WorkerInMessage = { type: "start"; file: File } | { type: "cancel" };

export type WorkerOutMessage =
  | { type: "progress"; phase: "reading"; pass: 1 | 2; percent: number }
  | { type: "progress"; phase: "uploading"; batch: number; batches: number }
  | { type: "done"; totals: ImportTotals; stats: ImportStats }
  | { type: "error"; code: ImportErrorCode }
  | { type: "cancelled" };

import type { ImportErrorCode } from "./messages";

export const MAX_RETRIES = 3;
export const BASE_DELAY_MS = 1000;
export const MAX_DELAY_MS = 30_000;

export type StatusAction =
  | { kind: "ok" }
  | { kind: "retry"; code: ImportErrorCode }
  | { kind: "fatal"; code: ImportErrorCode };

/** What to do with an HTTP status from POST /api/ingest. */
export function classifyStatus(status: number): StatusAction {
  if (status === 200) return { kind: "ok" };
  if (status === 429) return { kind: "retry", code: "rateLimited" };
  if (status >= 500) return { kind: "retry", code: "server" };
  if (status === 401) return { kind: "fatal", code: "unauthorized" };
  if (status === 403) return { kind: "fatal", code: "consentRequired" };
  if (status === 413) return { kind: "fatal", code: "tooLarge" };
  if (status === 400) return { kind: "fatal", code: "invalidData" };
  return { kind: "fatal", code: "unknown" };
}

/** Parses a Retry-After header (seconds, or an HTTP date) to milliseconds. Returns null if missing or invalid. */
export function parseRetryAfter(value: string | null | undefined, nowMs: number): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const date = Date.parse(trimmed);
  return Number.isNaN(date) ? null : Math.max(0, date - nowMs);
}

/**
 * Delay before retry number `attempt` (0 for the first retry): 1 s, 2 s, 4 s...
 * A server's Retry-After wins when it is longer. Everything is capped at 30 s.
 */
export function backoffDelayMs(attempt: number, retryAfterMs: number | null = null): number {
  const exponential = BASE_DELAY_MS * 2 ** attempt;
  return Math.min(MAX_DELAY_MS, Math.max(exponential, retryAfterMs ?? 0));
}

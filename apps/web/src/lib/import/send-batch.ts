import { ingestResponseSchema, type IngestRequest, type IngestResponse } from "@gym-track/contracts";
import type { ImportErrorCode } from "./messages";
import { backoffDelayMs, classifyStatus, MAX_RETRIES, parseRetryAfter } from "./retry";

/** An import failure with a code the page can translate. It never contains health data. */
export class ImportError extends Error {
  constructor(readonly code: ImportErrorCode) {
    super(code);
    this.name = "ImportError";
  }
}

export type SendDeps = {
  fetch: typeof fetch;
  /** Resolves after `ms`, or rejects when `signal` aborts. */
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  signal?: AbortSignal;
  now?: () => number;
  maxRetries?: number;
  endpoint?: string;
};

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * POST one batch to /api/ingest. Retries 429, 5xx and network errors up to `maxRetries` times
 * with exponential backoff (and Retry-After). Other errors throw ImportError at once.
 * If `signal` aborts, the abort reason is thrown.
 */
export async function sendBatch(batch: IngestRequest, deps: SendDeps): Promise<IngestResponse> {
  const { signal, now = Date.now, maxRetries = MAX_RETRIES, endpoint = "/api/ingest" } = deps;
  const body = JSON.stringify(batch);

  for (let attempt = 0; ; attempt++) {
    let failure: ImportErrorCode;
    let retryAfterMs: number | null = null;

    try {
      const response = await deps.fetch(endpoint, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body,
        signal,
      });
      const action = classifyStatus(response.status);
      if (action.kind === "ok") {
        const parsed = ingestResponseSchema.safeParse(await response.json().catch(() => null));
        if (!parsed.success) throw new ImportError("server");
        return parsed.data;
      }
      if (action.kind === "fatal") throw new ImportError(action.code);
      failure = action.code;
      retryAfterMs = parseRetryAfter(response.headers.get("retry-after"), now());
    } catch (error) {
      if (error instanceof ImportError) throw error;
      if (signal?.aborted) throw signal.reason ?? error;
      failure = "network";
    }

    if (attempt >= maxRetries) throw new ImportError(failure);
    await deps.sleep(backoffDelayMs(attempt, retryAfterMs), signal);
  }
}

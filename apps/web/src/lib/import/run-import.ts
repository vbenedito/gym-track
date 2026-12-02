import { chunksFromFile, parseAppleHealthExport, toIngestBatches } from "@gym-track/healthkit-mapper";
import { createProgressThrottle, percentRead } from "./progress";
import type { ImportErrorCode, WorkerOutMessage } from "./messages";
import { abortableSleep, ImportError, sendBatch } from "./send-batch";
import { addResponse, emptyTotals } from "./totals";

export type RunImportDeps = {
  file: Blob;
  post: (message: WorkerOutMessage) => void;
  signal: AbortSignal;
  fetch?: typeof fetch;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => number;
};

/**
 * The whole import: parse the file, send the batches one by one, post progress and the result.
 * Runs inside the Web Worker, but has no worker-only code so it can be tested in Node.
 * Posts exactly one final message: done, error or cancelled.
 * Nothing here logs or posts raw XML or health values.
 */
export async function runImport(deps: RunImportDeps): Promise<void> {
  const { file, post, signal } = deps;
  const now = deps.now ?? Date.now;
  const shouldPost = createProgressThrottle();
  let lastPass: 1 | 2 | 0 = 0;
  let lastPostedPercent = -1;

  // A pass is over when the next pass starts or the parse ends. Its last progress message can be dropped
  // by the throttle (or be below 100 for a file with multi-byte text), so always post 100% once.
  const finishPass = () => {
    if (lastPass !== 0 && lastPostedPercent !== 100) {
      post({ type: "progress", phase: "reading", pass: lastPass, percent: 100 });
    }
    lastPostedPercent = -1;
  };

  try {
    const result = await parseAppleHealthExport(chunksFromFile(file), {
      signal,
      onProgress: ({ pass, chars }) => {
        const percent = percentRead(chars, file.size);
        // Always show the first message of a pass; the throttle limits the rest.
        if (pass !== lastPass) {
          finishPass();
          lastPass = pass;
          shouldPost(percent, now());
        } else if (!shouldPost(percent, now())) {
          return;
        }
        lastPostedPercent = percent;
        post({ type: "progress", phase: "reading", pass, percent });
      },
    }).catch((error: unknown) => {
      if (signal.aborted) throw error;
      throw new ImportError("parseFailed");
    });

    finishPass();

    const batches = [...toIngestBatches(result)];
    let totals = emptyTotals();
    const send = { fetch: deps.fetch ?? fetch, sleep: deps.sleep ?? abortableSleep, signal, now };

    for (const [index, batch] of batches.entries()) {
      if (signal.aborted) throw signal.reason;
      post({ type: "progress", phase: "uploading", batch: index + 1, batches: batches.length });
      totals = addResponse(totals, await sendBatch(batch, send));
    }

    post({ type: "done", totals, stats: result.stats });
  } catch (error) {
    if (signal.aborted) post({ type: "cancelled" });
    else post({ type: "error", code: error instanceof ImportError ? error.code : ("unknown" satisfies ImportErrorCode) });
  }
}

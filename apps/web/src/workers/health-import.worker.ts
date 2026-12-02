import type { WorkerInMessage, WorkerOutMessage } from "@/lib/import/messages";
import { runImport } from "@/lib/import/run-import";

/**
 * Web Worker for the Apple Health import. All heavy work (parsing a file of hundreds of MB,
 * sending batches) happens here, so the page stays responsive. The logic lives in lib/import.
 */

let controller: AbortController | null = null;

const post = (message: WorkerOutMessage) => self.postMessage(message);

self.addEventListener("message", (event: MessageEvent<WorkerInMessage>) => {
  const message = event.data;
  if (message.type === "cancel") {
    controller?.abort();
    return;
  }
  if (message.type === "start" && !controller) {
    controller = new AbortController();
    const { signal } = controller;
    void runImport({ file: message.file, post, signal }).finally(() => {
      controller = null;
    });
  }
});

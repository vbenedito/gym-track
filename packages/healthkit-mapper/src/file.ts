import type { ExportChunks } from "./parse-export";

/**
 * Read a File or Blob as decoded text chunks, without loading it all into memory.
 * Uses TextDecoderStream, which is available in browsers and in Node 22.
 * (It reads with a reader because ReadableStream is not async iterable in every browser.)
 */
export function chunksFromFile(file: Blob): ExportChunks {
  return async function* chunks() {
    const reader = file.stream().pipeThrough(new TextDecoderStream()).getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        yield value;
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
  };
}

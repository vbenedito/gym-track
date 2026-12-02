import { readFileSync } from "node:fs";
import type { ExportChunks } from "../src";

/** Split text into chunks of the given sizes (repeated), so tags are cut in the middle. */
export function chunksOf(text: string, sizes: number[] = [1024, 3000, 2048, 777]): ExportChunks {
  return async function* chunks() {
    let position = 0;
    for (let i = 0; position < text.length; i++) {
      const size = sizes[i % sizes.length]!;
      yield text.slice(position, position + size);
      position += size;
    }
  };
}

export const fixtureText = readFileSync(new URL("./fixtures/export.synthetic.xml", import.meta.url), "utf8");

/** Epoch ms of a "-03:00" local time, for readable tests. */
export const at = (isoWithOffset: string): number => Date.parse(isoWithOffset);

// Writes a large synthetic Apple Health export for manual performance tests.
// Usage: node scripts/generate-synthetic-export.mjs <outfile> [--mb 300]
// Synthetic data only. The file is streamed to disk, so memory stays small.
import { createWriteStream } from "node:fs";
import { once } from "node:events";
import { syntheticExportChunks } from "./synthetic-export.mjs";

const args = process.argv.slice(2);
const outfile = args.find((arg, i) => !arg.startsWith("--") && args[i - 1] !== "--mb");
const mbIndex = args.indexOf("--mb");
const megabytes = mbIndex === -1 ? 300 : Number(args[mbIndex + 1]);

if (!outfile || !Number.isFinite(megabytes) || megabytes <= 0) {
  console.error("Usage: node scripts/generate-synthetic-export.mjs <outfile> [--mb 300]");
  process.exit(1);
}

/** Measure how many bytes one day takes, to turn the target size into a number of days. */
async function bytesPerDay() {
  const sampleDays = 20;
  let bytes = 0;
  for await (const chunk of syntheticExportChunks({ days: sampleDays })) bytes += Buffer.byteLength(chunk);
  return bytes / sampleDays;
}

const days = Math.max(1, Math.round((megabytes * 1024 * 1024) / (await bytesPerDay())));
const out = createWriteStream(outfile);
let written = 0;
for await (const chunk of syntheticExportChunks({ days })) {
  written += Buffer.byteLength(chunk);
  if (!out.write(chunk)) await once(out, "drain"); // Respect back-pressure.
}
out.end();
await once(out, "finish");
console.log(`Wrote ${(written / 1024 / 1024).toFixed(1)} MB (${days} days) to ${outfile}`);

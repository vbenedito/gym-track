import { describe, expect, it } from "vitest";
import { expectedContents, syntheticExportChunks } from "../scripts/synthetic-export.mjs";
import { parseAppleHealthExport, toIngestBatches } from "../src";

describe("performance (about 20 MB synthetic export)", () => {
  it("parses in a stream, in time, with the right counts", async () => {
    const days = 210;
    const expected = expectedContents(days);
    let sizeChars = 0;
    const open = async function* () {
      for await (const chunk of syntheticExportChunks({ days, seed: 42 })) {
        sizeChars += chunk.length;
        yield chunk;
      }
    };

    const startedAt = performance.now();
    const result = await parseAppleHealthExport(open);
    const seconds = (performance.now() - startedAt) / 1000;

    expect(sizeChars / 2).toBeGreaterThan(15_000_000); // two passes of about 20 MB
    expect(seconds).toBeLessThan(20);
    expect(result.workouts.filter((w) => w.kind === "run")).toHaveLength(expected.runs);
    expect(result.workouts.filter((w) => w.kind === "gym")).toHaveLength(expected.strengthWorkouts);
    expect(result.series).toHaveLength(expected.runs);
    expect(result.dailyMetrics).toHaveLength(expected.dailyMetrics);
    expect(result.stats.skippedRecords).toBe(0);

    // HR every 5 s and distance every 15 s: a series has a point for about every 30 s.
    for (const series of result.series) {
      expect(series.points.length).toBeGreaterThanOrEqual(59);
      expect(series.points.length).toBeLessThanOrEqual(120);
      expect(series.points.every((p) => p[1] !== null && p[2] !== null)).toBe(true);
    }
    // Overlapping watch + phone sleep is counted once.
    expect(result.dailyMetrics.every((m) => m.sleepMin !== null && m.sleepMin >= 360 && m.sleepMin <= 600)).toBe(true);

    const items = [...toIngestBatches(result)].reduce((sum, b) => sum + b.workouts.length + b.series.length + b.dailyMetrics.length, 0);
    expect(items).toBe(result.workouts.length + result.series.length + result.dailyMetrics.length);
  }, 30_000);
});

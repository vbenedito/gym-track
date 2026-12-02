import { describe, expect, it } from "vitest";
import { ingestDailyMetricSchema, ingestRequestSchema, ingestRunSeriesSchema, ingestWorkoutSchema } from "@gym-track/contracts";
import { chunksFromFile, parseAppleHealthExport, toIngestBatches } from "../src";
import { chunksOf, fixtureText } from "./helpers";

describe("parseAppleHealthExport (synthetic fixture)", () => {
  it("parses workouts, daily metrics and series that validate against the contract", async () => {
    const result = await parseAppleHealthExport(chunksOf(fixtureText));

    for (const w of result.workouts) expect(ingestWorkoutSchema.safeParse(w).success).toBe(true);
    for (const m of result.dailyMetrics) expect(ingestDailyMetricSchema.safeParse(m).success).toBe(true);
    for (const s of result.series) expect(ingestRunSeriesSchema.safeParse(s).success).toBe(true);
    for (const batch of toIngestBatches(result)) expect(ingestRequestSchema.safeParse(batch).success).toBe(true);

    expect(result.workouts.map((w) => [w.startAt, w.kind, w.activityType.replace("HKWorkoutActivityType", "")])).toEqual([
      ["2026-11-28T18:00:00-03:00", "gym", "TraditionalStrengthTraining"],
      ["2026-11-29T07:00:00-03:00", "run", "Running"],
      ["2026-11-29T18:00:00-03:00", "other", "Tennis"],
      ["2026-11-30T07:00:00-03:00", "run", "Running"],
    ]);
    expect(result.stats).toEqual({ records: 46, workouts: 5, skippedWorkouts: 1, duplicateWorkouts: 0, skippedRecords: 2 });
  });

  it("maps new-format and old-format workouts", async () => {
    const { workouts } = await parseAppleHealthExport(chunksOf(fixtureText));
    const [strength, run1, tennis, run2] = workouts;
    expect(strength).toMatchObject({ durationS: 3000, distanceM: null, energyKcal: 250, avgHr: 110, maxHr: 150 });
    expect(run1).toMatchObject({ durationS: 600, distanceM: 2000, energyKcal: 130, avgHr: 150, maxHr: 170 });
    expect(tennis?.energyKcal).toBeCloseTo(250.96, 1); // 1050 kJ
    expect(run2).toMatchObject({ durationS: 300, distanceM: 1000, energyKcal: 65, avgHr: null, maxHr: null });
  });

  it("aggregates daily metrics by local date, merging overlapping sleep", async () => {
    const { dailyMetrics } = await parseAppleHealthExport(chunksOf(fixtureText));
    expect(dailyMetrics).toEqual([
      { date: "2026-11-28", hrvMs: 45, restingHr: 55, sleepMin: 420, vo2max: null },
      { date: "2026-11-29", hrvMs: 48.5, restingHr: 54, sleepMin: 420, vo2max: 47.4 },
      { date: "2026-11-30", hrvMs: 48, restingHr: 53, sleepMin: 435, vo2max: 47.5 },
    ]);
  });

  it("builds the run series from HR and distance inside the runs only", async () => {
    const { series, workouts } = await parseAppleHealthExport(chunksOf(fixtureText));
    const [, run1, , run2] = workouts;
    expect(series.map((s) => s.workoutSourceId)).toEqual([run1?.sourceId, run2?.sourceId]);

    // Run 1: five 2-minute distance samples of 400 m = 300 s/km in all 20 buckets.
    const first = series[0]!.points;
    expect(first).toHaveLength(20);
    expect(first.every((p) => p[2] === 300)).toBe(true);
    expect(first.filter((p) => p[1] !== null)).toEqual([
      [0, 120, 300],
      [30, 130, 300],
      [60, 143, 300], // 140 and 146
      [570, 160, 300],
    ]);

    // Run 2: one 1 km sample over 5 minutes, spread over 10 buckets.
    const second = series[1]!.points;
    expect(second).toHaveLength(10);
    expect(second.filter((p) => p[1] !== null)).toEqual([
      [0, 127, 300],
      [150, 150, 300],
    ]);
  });

  it("gives the same result for any chunk size", async () => {
    const reference = await parseAppleHealthExport(chunksOf(fixtureText, [1_000_000]));
    for (const sizes of [[1], [7], [1024], [4096, 13]]) {
      expect(await parseAppleHealthExport(chunksOf(fixtureText, sizes))).toEqual(reference);
    }
  });

  it("reads the file twice only when there are runs", async () => {
    let opens = 0;
    const countingOpen = (text: string) => () => {
      opens++;
      return chunksOf(text)();
    };
    await parseAppleHealthExport(countingOpen(fixtureText));
    expect(opens).toBe(2);

    opens = 0;
    const noRuns = fixtureText.replaceAll("HKWorkoutActivityTypeRunning", "HKWorkoutActivityTypeWalking");
    const result = await parseAppleHealthExport(countingOpen(noRuns));
    expect(opens).toBe(1);
    expect(result.series).toEqual([]);
  });

  it("skips a duplicated workout and counts it", async () => {
    const workout = /<Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="5"[^>]*totalDistance[^>]*\/>/.exec(fixtureText)![0];
    const text = fixtureText.replace("</HealthData>", `${workout}\n</HealthData>`);
    const result = await parseAppleHealthExport(chunksOf(text));
    expect(result.workouts).toHaveLength(4);
    expect(result.stats.duplicateWorkouts).toBe(1);
  });

  it("reports progress for both passes", async () => {
    const padding = ` <!-- ${"x".repeat(100)} -->\n`.repeat(30_000); // about 3 MB of ignored text
    const big = fixtureText.replace("</HealthData>", `${padding}</HealthData>`);
    const progress: Array<{ pass: number; chars: number }> = [];
    await parseAppleHealthExport(chunksOf(big, [64_000]), { onProgress: (p) => progress.push(p) });
    expect(progress.filter((p) => p.pass === 1).length).toBeGreaterThanOrEqual(3);
    expect(progress.some((p) => p.pass === 2)).toBe(true);
    for (const pass of [1, 2]) {
      const chars = progress.filter((p) => p.pass === pass).map((p) => p.chars);
      expect(chars).toEqual([...chars].sort((a, b) => a - b));
      expect(chars.at(-1)).toBe(big.length);
    }
  });

  it("stops when the signal is aborted", async () => {
    const controller = new AbortController();
    const promise = parseAppleHealthExport(chunksOf(fixtureText, [500]), {
      signal: controller.signal,
      onProgress: () => controller.abort(),
    });
    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("parseAppleHealthExport (errors)", () => {
  it("throws a clear error for broken XML", async () => {
    await expect(parseAppleHealthExport(chunksOf("<HealthData><Record type='x'></HealthData>"))).rejects.toThrow(
      /not valid Apple Health XML/,
    );
  });

  it("throws for a truncated file", async () => {
    await expect(parseAppleHealthExport(chunksOf(fixtureText.slice(0, 5000)))).rejects.toThrow(/not valid Apple Health XML/);
  });

  it("throws for XML that is not a health export", async () => {
    await expect(parseAppleHealthExport(chunksOf("<?xml version='1.0'?><html/>"))).rejects.toThrow(/not an Apple Health export/);
    await expect(parseAppleHealthExport(chunksOf(""))).rejects.toThrow();
  });
});

describe("chunksFromFile", () => {
  it("decodes a Blob to text, including characters split across chunks", async () => {
    const text = `${fixtureText}<!-- ${"é⌚".repeat(5000)} -->`;
    const chunks: string[] = [];
    for await (const chunk of chunksFromFile(new Blob([text]))()) chunks.push(chunk);
    expect(chunks.join("")).toBe(text);
  });

  it("works as a source for the parser", async () => {
    const result = await parseAppleHealthExport(chunksFromFile(new Blob([fixtureText])));
    expect(result.workouts).toHaveLength(4);
  });
});

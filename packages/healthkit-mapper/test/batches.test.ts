import { describe, expect, it } from "vitest";
import {
  INGEST_MAX_ITEMS,
  ingestRequestSchema,
  type IngestDailyMetric,
  type IngestRunSeries,
  type IngestWorkout,
} from "@gym-track/contracts";
import { toIngestBatches } from "../src";

function workout(i: number, kind: "run" | "gym" = "run"): IngestWorkout {
  const day = String((i % 28) + 1).padStart(2, "0");
  return {
    source: "xml",
    sourceId: `xml:${i}`,
    kind,
    activityType: "HKWorkoutActivityTypeRunning",
    startAt: `2026-11-${day}T06:00:00-03:00`,
    endAt: `2026-11-${day}T06:30:00-03:00`,
    durationS: 1800,
    distanceM: 5000,
    energyKcal: 300,
    avgHr: 150,
    maxHr: 170,
  };
}

const seriesOf = (i: number, points = 3): IngestRunSeries => ({
  source: "xml",
  workoutSourceId: `xml:${i}`,
  points: Array.from({ length: points }, (_, p) => [p * 30, 150, 300] as [number, number, number]),
});

const metric = (i: number): IngestDailyMetric => ({
  date: new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10),
  hrvMs: 50,
  restingHr: 55,
  sleepMin: 420,
  vo2max: null,
});

function build(runs: number, metrics: number, points = 3) {
  return {
    workouts: Array.from({ length: runs }, (_, i) => workout(i)),
    series: Array.from({ length: runs }, (_, i) => seriesOf(i, points)),
    dailyMetrics: Array.from({ length: metrics }, (_, i) => metric(i)),
  };
}

describe("toIngestBatches", () => {
  it("yields nothing for an empty result", () => {
    expect([...toIngestBatches({ workouts: [], dailyMetrics: [], series: [] })]).toEqual([]);
  });

  it("puts a small result in one valid request", () => {
    const batches = [...toIngestBatches(build(2, 3))];
    expect(batches).toHaveLength(1);
    expect(ingestRequestSchema.safeParse(batches[0]).success).toBe(true);
  });

  it("keeps every batch at or under maxItems and every item exactly once", () => {
    const result = build(400, 700);
    const batches = [...toIngestBatches(result)];
    const counts = batches.map((b) => b.workouts.length + b.series.length + b.dailyMetrics.length);
    expect(Math.max(...counts)).toBeLessThanOrEqual(INGEST_MAX_ITEMS);
    expect(batches.length).toBeGreaterThan(1);
    expect(batches.flatMap((b) => b.workouts)).toEqual(result.workouts);
    expect(batches.flatMap((b) => b.series)).toEqual(result.series);
    expect(batches.flatMap((b) => b.dailyMetrics)).toEqual(result.dailyMetrics);
    for (const batch of batches) expect(ingestRequestSchema.safeParse(batch).success).toBe(true);
  });

  it("never puts a series before its workout, even with a tiny maxItems", () => {
    for (const maxItems of [1, 2, 3, 7]) {
      const seen = new Set<string>();
      for (const batch of toIngestBatches(build(30, 5), maxItems)) {
        expect(batch.workouts.length + batch.series.length + batch.dailyMetrics.length).toBeLessThanOrEqual(maxItems);
        for (const w of batch.workouts) seen.add(w.sourceId);
        for (const s of batch.series) expect(seen.has(s.workoutSourceId)).toBe(true);
      }
    }
  });

  it("keeps a workout and its series together when they fit", () => {
    const batches = [...toIngestBatches(build(10, 0), 5)];
    for (const batch of batches) {
      expect(batch.series.map((s) => s.workoutSourceId)).toEqual(batch.workouts.slice(0, batch.series.length).map((w) => w.sourceId));
    }
    expect(batches.map((b) => b.workouts.length)).toEqual([2, 2, 2, 2, 2]);
  });

  it("keeps each batch under the JSON size limit", () => {
    const result = build(60, 0, 720); // big series
    const limit = 100_000;
    const batches = [...toIngestBatches(result, INGEST_MAX_ITEMS, limit)];
    expect(batches.length).toBeGreaterThan(1);
    for (const batch of batches) expect(JSON.stringify(batch).length).toBeLessThanOrEqual(limit + 200);
    expect(batches.flatMap((b) => b.series)).toHaveLength(60);
  });

  it("drops series whose workout is missing and rejects a bad maxItems", () => {
    const batches = [...toIngestBatches({ workouts: [], dailyMetrics: [metric(0)], series: [seriesOf(9)] })];
    expect(batches.flatMap((b) => b.series)).toEqual([]);
    expect(() => [...toIngestBatches(build(1, 1), 0)]).toThrow(RangeError);
  });
});

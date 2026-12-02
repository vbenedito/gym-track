import { describe, expect, it } from "vitest";
import {
  INGEST_MAX_ITEMS,
  ingestDailyMetricSchema,
  ingestRequestSchema,
  ingestRunSeriesSchema,
  ingestWorkoutSchema,
  type IngestDailyMetric,
  type IngestWorkout,
} from "../src";

// Synthetic data only.
const run: IngestWorkout = {
  source: "xml",
  sourceId: "xml:3f9a1c",
  kind: "run",
  activityType: "HKWorkoutActivityTypeRunning",
  startAt: "2026-11-30T06:00:00-03:00",
  endAt: "2026-11-30T06:45:00-03:00",
  durationS: 2700,
  distanceM: 8000,
  energyKcal: 560,
  avgHr: 152,
  maxHr: 178,
};

const metric: IngestDailyMetric = { date: "2026-11-30", hrvMs: 48.5, restingHr: 54, sleepMin: 420, vo2max: 47.2 };

describe("ingestWorkoutSchema", () => {
  it("accepts a valid run", () => {
    expect(ingestWorkoutSchema.parse(run)).toEqual(run);
  });

  it("accepts a workout without optional metrics", () => {
    const gym = { ...run, kind: "gym", distanceM: null, energyKcal: null, avgHr: null, maxHr: null };
    expect(ingestWorkoutSchema.safeParse(gym).success).toBe(true);
  });

  it("rejects an end before the start", () => {
    expect(ingestWorkoutSchema.safeParse({ ...run, endAt: "2026-11-30T05:00:00-03:00" }).success).toBe(false);
  });

  it("rejects unsafe source ids and impossible heart rates", () => {
    expect(ingestWorkoutSchema.safeParse({ ...run, sourceId: "a b'; drop" }).success).toBe(false);
    expect(ingestWorkoutSchema.safeParse({ ...run, avgHr: 400 }).success).toBe(false);
  });

  it("rejects an unknown kind", () => {
    expect(ingestWorkoutSchema.safeParse({ ...run, kind: "swim" }).success).toBe(false);
  });
});

describe("ingestDailyMetricSchema", () => {
  it("accepts a partial day", () => {
    expect(ingestDailyMetricSchema.safeParse({ ...metric, hrvMs: null, vo2max: null }).success).toBe(true);
  });

  it("rejects a day without any value", () => {
    const empty = { date: "2026-11-30", hrvMs: null, restingHr: null, sleepMin: null, vo2max: null };
    expect(ingestDailyMetricSchema.safeParse(empty).success).toBe(false);
  });

  it("rejects a date-time instead of a date", () => {
    expect(ingestDailyMetricSchema.safeParse({ ...metric, date: "2026-11-30T00:00:00Z" }).success).toBe(false);
  });
});

describe("ingestRunSeriesSchema", () => {
  const series = { source: "xml", workoutSourceId: run.sourceId, points: [[0, 120, null], [30, 140, 330], [60, null, 325]] };

  it("accepts sorted points with gaps", () => {
    expect(ingestRunSeriesSchema.safeParse(series).success).toBe(true);
  });

  it("rejects unsorted or duplicate times", () => {
    expect(ingestRunSeriesSchema.safeParse({ ...series, points: [[30, 140, 330], [0, 120, 330]] }).success).toBe(false);
    expect(ingestRunSeriesSchema.safeParse({ ...series, points: [[0, 140, 330], [0, 120, 330]] }).success).toBe(false);
  });
});

describe("ingestRequestSchema", () => {
  it("fills missing lists with empty arrays", () => {
    const parsed = ingestRequestSchema.parse({ dailyMetrics: [metric] });
    expect(parsed.workouts).toEqual([]);
    expect(parsed.series).toEqual([]);
  });

  it("rejects an empty request", () => {
    expect(ingestRequestSchema.safeParse({}).success).toBe(false);
  });

  it(`accepts ${INGEST_MAX_ITEMS} items and rejects one more`, () => {
    const workouts = Array.from({ length: INGEST_MAX_ITEMS }, (_, i) => ({ ...run, sourceId: `xml:${i}` }));
    expect(ingestRequestSchema.safeParse({ workouts }).success).toBe(true);
    expect(ingestRequestSchema.safeParse({ workouts, dailyMetrics: [metric] }).success).toBe(false);
  });

  it("rejects duplicates inside one request", () => {
    expect(ingestRequestSchema.safeParse({ workouts: [run, run] }).success).toBe(false);
    expect(ingestRequestSchema.safeParse({ dailyMetrics: [metric, metric] }).success).toBe(false);
  });

  it("does not echo the duplicate key in the error message", () => {
    const result = ingestRequestSchema.safeParse({ workouts: [run, run], dailyMetrics: [metric, metric] });
    expect(result.success).toBe(false);
    if (result.success) return;
    const messages = JSON.stringify(result.error.issues);
    expect(messages).toContain("Duplicate item in one request");
    expect(messages).not.toContain(run.sourceId);
    expect(messages).not.toContain(metric.date);
  });
});

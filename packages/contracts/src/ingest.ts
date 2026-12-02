import { z } from "zod";

/**
 * Shared ingest format for POST /api/ingest.
 *
 * The web XML import (#2) and the future iOS HealthKit sync (#20) both send this payload,
 * so the server has one code path for health data. Only summaries are sent:
 * no raw samples, no GPS, never the raw XML.
 */

/** Max number of items (workouts + daily metrics + series) in one ingest request. */
export const INGEST_MAX_ITEMS = 500;
/** Max points in one run series (about 6 hours at one point every 30 seconds). */
export const RUN_SERIES_MAX_POINTS = 720;
/** Target spacing between run series points, in seconds. */
export const RUN_SERIES_INTERVAL_S = 30;

export const INGEST_SOURCES = ["xml", "healthkit"] as const;
export const ingestSourceSchema = z.enum(INGEST_SOURCES);
export type IngestSource = z.infer<typeof ingestSourceSchema>;

export const WORKOUT_KINDS = ["run", "gym", "other"] as const;
export const workoutKindSchema = z.enum(WORKOUT_KINDS);
export type WorkoutKind = z.infer<typeof workoutKindSchema>;

/** Stable id of a record in its source (HealthKit UUID, or a hash for XML records). */
export const sourceIdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9:_-]+$/, { message: "Source id may only contain letters, digits, ':', '_' and '-'" });

const isoDateTime = z.iso.datetime({ offset: true });
/** A calendar date (YYYY-MM-DD) in the user's local time. */
const localDate = z.iso.date();

const heartRate = z.number().int().min(20).max(250);

export const ingestWorkoutSchema = z
  .object({
    source: ingestSourceSchema,
    sourceId: sourceIdSchema,
    kind: workoutKindSchema,
    /** HealthKit activity type, e.g. "HKWorkoutActivityTypeRunning". */
    activityType: z.string().min(1).max(100),
    startAt: isoDateTime,
    endAt: isoDateTime,
    durationS: z.number().int().min(1).max(7 * 24 * 3600),
    distanceM: z.number().min(0).max(1_000_000).nullable(),
    energyKcal: z.number().min(0).max(50_000).nullable(),
    avgHr: heartRate.nullable(),
    maxHr: heartRate.nullable(),
  })
  .refine((w) => Date.parse(w.endAt) >= Date.parse(w.startAt), {
    message: "endAt must not be before startAt",
    path: ["endAt"],
  });
export type IngestWorkout = z.infer<typeof ingestWorkoutSchema>;

/**
 * A daily metric is a full-day snapshot. The server replaces the whole row for that date,
 * so a client must send every value it knows for the day (not only the ones that changed).
 * A value that is left out (null) overwrites an older value that was stored for the same date.
 */
export const ingestDailyMetricSchema = z
  .object({
    date: localDate,
    /** Mean heart rate variability (SDNN) of the day, in ms. */
    hrvMs: z.number().min(1).max(500).nullable(),
    /** Resting heart rate of the day, in bpm. */
    restingHr: heartRate.nullable(),
    /** Minutes asleep in the night that ended on this date. */
    sleepMin: z.number().int().min(0).max(24 * 60).nullable(),
    /** VO2 max estimate, in mL/(kg·min). */
    vo2max: z.number().min(10).max(100).nullable(),
  })
  .refine((m) => m.hrvMs !== null || m.restingHr !== null || m.sleepMin !== null || m.vo2max !== null, {
    message: "A daily metric needs at least one value",
  });
export type IngestDailyMetric = z.infer<typeof ingestDailyMetricSchema>;

/**
 * One point of a run series: [seconds since workout start, heart rate (bpm), pace (seconds per km)].
 * HR or pace is null when the bucket has no sample.
 */
export const runSeriesPointSchema = z.tuple([
  z.number().int().min(0).max(7 * 24 * 3600),
  heartRate.nullable(),
  z.number().int().min(60).max(3600).nullable(),
]);
export type RunSeriesPoint = z.infer<typeof runSeriesPointSchema>;

export const ingestRunSeriesSchema = z.object({
  source: ingestSourceSchema,
  /** sourceId of the run this series belongs to. The run must be in the same request or already stored. */
  workoutSourceId: sourceIdSchema,
  points: z
    .array(runSeriesPointSchema)
    .min(1)
    .max(RUN_SERIES_MAX_POINTS)
    .refine((points) => points.every((p, i) => i === 0 || p[0] > points[i - 1]![0]), {
      message: "Points must be sorted by time, without duplicates",
    }),
});
export type IngestRunSeries = z.infer<typeof ingestRunSeriesSchema>;

export const ingestRequestSchema = z
  .object({
    workouts: z.array(ingestWorkoutSchema).default([]),
    dailyMetrics: z.array(ingestDailyMetricSchema).default([]),
    series: z.array(ingestRunSeriesSchema).default([]),
  })
  .superRefine((req, ctx) => {
    const total = req.workouts.length + req.dailyMetrics.length + req.series.length;
    if (total === 0) {
      ctx.addIssue({ code: "custom", message: "The request has no items" });
    }
    if (total > INGEST_MAX_ITEMS) {
      ctx.addIssue({ code: "custom", message: `At most ${INGEST_MAX_ITEMS} items per request (got ${total})` });
    }
    addDuplicateIssues(ctx, "workouts", req.workouts.map((w) => `${w.source}:${w.sourceId}`));
    addDuplicateIssues(ctx, "dailyMetrics", req.dailyMetrics.map((m) => m.date));
    addDuplicateIssues(ctx, "series", req.series.map((s) => `${s.source}:${s.workoutSourceId}`));
  });
export type IngestRequest = z.infer<typeof ingestRequestSchema>;
/** The request before defaults are applied (what a client may send). */
export type IngestRequestInput = z.input<typeof ingestRequestSchema>;

function addDuplicateIssues(ctx: z.RefinementCtx, path: string, keys: string[]): void {
  const seen = new Set<string>();
  for (const key of keys) {
    if (seen.has(key)) {
      // The message must not contain the key: error responses never carry health data.
      ctx.addIssue({ code: "custom", path: [path], message: "Duplicate item in one request" });
      return;
    }
    seen.add(key);
  }
}

const count = z.number().int().min(0);
const ingestCountsSchema = z.object({ inserted: count, updated: count, skipped: count });

/**
 * Per-kind result. A re-sent, unchanged item is "skipped".
 * A series whose run is not stored (and not in the request) is "skipped" too.
 */
export const ingestResponseSchema = z.object({
  workouts: ingestCountsSchema,
  dailyMetrics: ingestCountsSchema,
  series: ingestCountsSchema,
});
export type IngestCounts = z.infer<typeof ingestCountsSchema>;
export type IngestResponse = z.infer<typeof ingestResponseSchema>;

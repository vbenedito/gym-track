import {
  INGEST_MAX_ITEMS,
  type IngestDailyMetric,
  type IngestRequest,
  type IngestRunSeries,
  type IngestWorkout,
} from "@gym-track/contracts";
import type { ParseResult } from "./parse-export";

/** Target size of one request body, in JSON characters. */
export const INGEST_MAX_JSON_CHARS = 1_000_000;

type Item =
  | { kind: "workouts"; value: IngestWorkout }
  | { kind: "series"; value: IngestRunSeries }
  | { kind: "dailyMetrics"; value: IngestDailyMetric };

/**
 * Split a parse result into ingest requests of at most `maxItems` items and about `maxJsonChars` of JSON.
 *
 * A run's series is always in the same request as its workout, or in a later one, never an earlier one
 * (the server needs the workout to exist). Series whose workout is not in the result are dropped.
 */
export function* toIngestBatches(
  result: Pick<ParseResult, "workouts" | "dailyMetrics" | "series">,
  maxItems: number = INGEST_MAX_ITEMS,
  maxJsonChars: number = INGEST_MAX_JSON_CHARS,
): Generator<IngestRequest> {
  if (!Number.isInteger(maxItems) || maxItems < 1) throw new RangeError("maxItems must be a positive integer");

  let batch = new Batch();
  for (const group of groups(result)) {
    // A group that is bigger than a whole batch is split; the workout still comes first.
    const parts = group.length <= maxItems ? [group] : group.map((item) => [item]);
    for (const part of parts) {
      const chars = part.reduce((sum, item) => sum + JSON.stringify(item.value).length, 0);
      if (batch.count > 0 && (batch.count + part.length > maxItems || batch.chars + chars > maxJsonChars)) {
        yield batch.toRequest();
        batch = new Batch();
      }
      batch.add(part, chars);
    }
  }
  if (batch.count > 0) yield batch.toRequest();
}

/** Items that should travel together: a workout with its series, or a single daily metric. */
function* groups(result: Pick<ParseResult, "workouts" | "dailyMetrics" | "series">): Generator<Item[]> {
  const seriesByWorkout = new Map(result.series.map((s) => [s.workoutSourceId, s]));
  for (const workout of result.workouts) {
    const group: Item[] = [{ kind: "workouts", value: workout }];
    const series = seriesByWorkout.get(workout.sourceId);
    if (series) group.push({ kind: "series", value: series });
    yield group;
  }
  for (const metric of result.dailyMetrics) yield [{ kind: "dailyMetrics", value: metric }];
}

class Batch {
  count = 0;
  chars = 0;
  private readonly workouts: IngestWorkout[] = [];
  private readonly dailyMetrics: IngestDailyMetric[] = [];
  private readonly series: IngestRunSeries[] = [];

  add(items: readonly Item[], chars: number): void {
    for (const item of items) {
      if (item.kind === "workouts") this.workouts.push(item.value);
      else if (item.kind === "series") this.series.push(item.value);
      else this.dailyMetrics.push(item.value);
    }
    this.count += items.length;
    this.chars += chars;
  }

  toRequest(): IngestRequest {
    return { workouts: this.workouts, dailyMetrics: this.dailyMetrics, series: this.series };
  }
}

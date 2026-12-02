import type { IngestDailyMetric, IngestRunSeries, IngestWorkout } from "@gym-track/contracts";
import { SaxesParser } from "saxes";
import type { XmlAttributes } from "./attributes";
import { DailyMetricsAggregator } from "./daily";
import { RunSeriesBuilder, type RunWindow } from "./series";
import { mapWorkout } from "./workout";

/** Returns the decoded text of the export in chunks. It is called once per pass. */
export type ExportChunks = () => AsyncIterable<string>;

export interface ParseProgress {
  pass: 1 | 2;
  /** Characters read so far in this pass. For a mostly ASCII file this is close to the bytes read. */
  chars: number;
}

export interface ParseOptions {
  /** Called about once per megabyte of text, and at the end of each pass. */
  onProgress?: (progress: ParseProgress) => void;
  signal?: AbortSignal;
}

export interface ParseStats {
  /** <Record> elements seen in pass 1 (of any type). */
  records: number;
  /** <Workout> elements seen. */
  workouts: number;
  /** Workouts that could not be mapped (bad dates, missing type, ...). */
  skippedWorkouts: number;
  /** Workouts with the same id as an earlier one. */
  duplicateWorkouts: number;
  /** Records we use (daily metrics, HR and distance in runs) that were malformed. */
  skippedRecords: number;
}

export interface ParseResult {
  workouts: IngestWorkout[];
  dailyMetrics: IngestDailyMetric[];
  series: IngestRunSeries[];
  stats: ParseStats;
}

const PROGRESS_STEP_CHARS = 1_000_000;

/**
 * Parse an Apple Health export.xml as a stream, without keeping the records in memory.
 * Works in Node and in a browser Web Worker.
 *
 * Pass 1 reads workouts and daily metrics and notes where the runs are.
 * Pass 2 (only if there are runs) reads HR and distance samples inside those runs to build the series.
 *
 * Malformed single records are skipped and counted. Broken XML throws an Error.
 * If `signal` is aborted, the promise rejects with the signal's reason.
 */
export async function parseAppleHealthExport(open: ExportChunks, options: ParseOptions = {}): Promise<ParseResult> {
  const stats: ParseStats = { records: 0, workouts: 0, skippedWorkouts: 0, duplicateWorkouts: 0, skippedRecords: 0 };
  const daily = new DailyMetricsAggregator();
  const found: Array<{ workout: IngestWorkout; startMs: number }> = [];
  const seenIds = new Set<string>();
  let sawRoot = false;
  let current: { attributes: XmlAttributes; statistics: XmlAttributes[] } | null = null;

  await scan(open, 1, options, {
    opentag(name, attributes) {
      switch (name) {
        case "HealthData":
          sawRoot = true;
          break;
        case "Record":
          stats.records++;
          if (daily.add(attributes) === "invalid") stats.skippedRecords++;
          break;
        case "Workout":
          current = { attributes, statistics: [] };
          break;
        case "WorkoutStatistics":
          current?.statistics.push(attributes);
          break;
      }
    },
    closetag(name) {
      if (name !== "Workout" || !current) return;
      stats.workouts++;
      const workout = mapWorkout(current.attributes, current.statistics);
      current = null;
      if (!workout) stats.skippedWorkouts++;
      else if (seenIds.has(workout.sourceId)) stats.duplicateWorkouts++;
      else {
        seenIds.add(workout.sourceId);
        found.push({ workout, startMs: Date.parse(workout.startAt) });
      }
    },
  });

  if (!sawRoot) throw new Error("This file is not an Apple Health export: no <HealthData> element found.");

  found.sort((a, b) => a.startMs - b.startMs);
  const workouts = found.map((f) => f.workout);
  const runs: RunWindow[] = found
    .filter((f) => f.workout.kind === "run")
    .map((f) => ({ sourceId: f.workout.sourceId, startMs: f.startMs, endMs: Date.parse(f.workout.endAt) }));

  let series: IngestRunSeries[] = [];
  if (runs.length > 0) {
    const builder = new RunSeriesBuilder(runs);
    await scan(open, 2, options, {
      opentag(name, attributes) {
        if (name === "Record" && builder.add(attributes) === "invalid") stats.skippedRecords++;
      },
    });
    series = builder.result();
  }

  return { workouts, dailyMetrics: daily.result(), series, stats };
}

interface TagHandlers {
  opentag?: (name: string, attributes: XmlAttributes) => void;
  closetag?: (name: string) => void;
}

/** Feed all chunks of one pass to a SAX parser. */
async function scan(open: ExportChunks, pass: 1 | 2, options: ParseOptions, handlers: TagHandlers): Promise<void> {
  const parser = new SaxesParser();
  if (handlers.opentag) {
    const { opentag } = handlers;
    parser.on("opentag", (tag) => opentag(tag.name, tag.attributes));
  }
  if (handlers.closetag) {
    const { closetag } = handlers;
    parser.on("closetag", (tag) => closetag(tag.name));
  }

  let chars = 0;
  let reportedAt = 0;
  for await (const chunk of open()) {
    options.signal?.throwIfAborted();
    guard(() => parser.write(chunk));
    chars += chunk.length;
    if (chars - reportedAt >= PROGRESS_STEP_CHARS) {
      reportedAt = chars;
      options.onProgress?.({ pass, chars });
    }
  }
  guard(() => parser.close());
  options.onProgress?.({ pass, chars });
}

/** Run a parser call and turn saxes errors into a clear message. */
function guard(action: () => void): void {
  try {
    action();
  } catch (error) {
    const reason = error instanceof Error ? error.message.replace(/\s+/g, " ") : String(error);
    throw new Error(`The file is not valid Apple Health XML: ${reason}`, { cause: error });
  }
}

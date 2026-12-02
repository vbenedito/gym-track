/**
 * @gym-track/healthkit-mapper
 *
 * Maps Apple Health XML export data to the shared ingest format (@gym-track/contracts):
 * a streaming parser for export.xml, plus the small mappers it uses (workouts, daily metrics,
 * run series) and a helper that splits the result into ingest requests.
 * The code has no Node or browser specific imports, so it runs in both (including a Web Worker).
 * The HealthKit mapping for the iOS app (#20) will live here too.
 */
export { classifyWorkout } from "./classify";
export { parseHealthDate, type HealthDate } from "./dates";
export { fnv1a64, xmlSourceId, type WorkoutIdentity } from "./source-id";
export { mapWorkout } from "./workout";
export { DailyMetricsAggregator, type AddResult } from "./daily";
export { RunSeriesBuilder, type RunWindow } from "./series";
export {
  parseAppleHealthExport,
  type ExportChunks,
  type ParseOptions,
  type ParseProgress,
  type ParseResult,
  type ParseStats,
} from "./parse-export";
export { chunksFromFile } from "./file";
export { toIngestBatches, INGEST_MAX_JSON_CHARS } from "./batches";
export type { XmlAttributes } from "./attributes";

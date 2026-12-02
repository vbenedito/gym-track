import { RUN_SERIES_INTERVAL_S, RUN_SERIES_MAX_POINTS, type IngestRunSeries, type RunSeriesPoint } from "@gym-track/contracts";
import { parseNumber, withinRange, type XmlAttributes } from "./attributes";
import { parseHealthTime } from "./dates";
import { HK } from "./identifiers";
import { toMeters } from "./units";

const BUCKET_MS = RUN_SERIES_INTERVAL_S * 1000;
const MIN_PACE_S_PER_KM = 60;
const MAX_PACE_S_PER_KM = 3600;

/** The time span of one run. Both times are in epoch milliseconds. */
export interface RunWindow {
  sourceId: string;
  startMs: number;
  endMs: number;
}

interface Bucket {
  hrSum: number;
  hrCount: number;
  meters: number;
  /** Seconds of the bucket that are covered by distance samples. */
  coveredS: number;
}

interface Run {
  window: RunWindow;
  buckets: Map<number, Bucket>;
}

const NO_RUNS: readonly Run[] = [];

/**
 * Builds the heart rate / pace series of runs from raw HR and distance samples.
 *
 * Each run is cut into 30 s buckets from its start. HR is the rounded mean of the samples in a bucket.
 * Pace is seconds per km: the distance in the bucket divided by the time that distance samples cover.
 * A distance sample is spread over the buckets it touches, in proportion to the overlap.
 *
 * Finding the runs for a sample is O(log n) (sorted windows + binary search),
 * because an export can have millions of HR samples.
 */
export class RunSeriesBuilder {
  private readonly runs: Run[];
  private readonly starts: number[];
  /** maxEnds[i] is the latest end among runs 0..i. It lets the backward scan stop early. */
  private readonly maxEnds: number[];

  constructor(windows: readonly RunWindow[]) {
    this.runs = windows
      .map((window) => ({ window, buckets: new Map<number, Bucket>() }))
      .sort((a, b) => a.window.startMs - b.window.startMs);
    this.starts = this.runs.map((run) => run.window.startMs);
    this.maxEnds = [];
    let maxEnd = -Infinity;
    for (const run of this.runs) {
      maxEnd = Math.max(maxEnd, run.window.endMs);
      this.maxEnds.push(maxEnd);
    }
  }

  /** Add a heart rate sample taken at `atMs`. Samples outside every run (a run is [start, end)), or outside 20-250 bpm, are ignored. */
  addHeartRate(atMs: number, bpm: number): void {
    if (withinRange(bpm, 20, 250) === null) return;
    for (const run of this.runsOverlapping(atMs, atMs)) {
      // The run is the half-open window [start, end): a sample exactly at the end would make an extra bucket.
      if (atMs >= run.window.endMs) continue;
      const bucket = this.bucket(run, Math.floor((atMs - run.window.startMs) / BUCKET_MS));
      if (!bucket) continue;
      bucket.hrSum += bpm;
      bucket.hrCount += 1;
    }
  }

  /** Add a distance sample covering [startMs, endMs]. Samples with no duration are ignored. */
  addDistance(startMs: number, endMs: number, meters: number): void {
    const length = endMs - startMs;
    if (length <= 0 || meters < 0) return;

    for (const run of this.runsOverlapping(startMs, endMs)) {
      const from = Math.max(startMs, run.window.startMs);
      const to = Math.min(endMs, run.window.endMs);
      const first = Math.floor((from - run.window.startMs) / BUCKET_MS);
      const last = Math.floor((to - run.window.startMs) / BUCKET_MS);
      for (let index = first; index <= last; index++) {
        const bucketStart = run.window.startMs + index * BUCKET_MS;
        const overlap = Math.min(to, bucketStart + BUCKET_MS) - Math.max(from, bucketStart);
        if (overlap <= 0) continue;
        const bucket = this.bucket(run, index);
        if (!bucket) break; // Past the point cap.
        bucket.meters += (meters * overlap) / length;
        bucket.coveredS += overlap / 1000;
      }
    }
  }

  /**
   * Add a <Record> element if it is a heart rate or distance sample.
   * Returns "ignored" for other records and for samples outside every run, "invalid" for broken ones.
   */
  add(record: XmlAttributes): "added" | "ignored" | "invalid" {
    if (record.type === HK.heartRate) {
      const at = parseHealthTime(record.startDate);
      if (at === null) return "invalid";
      if (this.runsOverlapping(at, at) === NO_RUNS) return "ignored";
      const bpm = parseNumber(record.value);
      if (bpm === null || record.unit !== "count/min") return "invalid";
      this.addHeartRate(at, bpm);
      return "added";
    }

    if (record.type === HK.distanceWalkingRunning) {
      const start = parseHealthTime(record.startDate);
      const end = parseHealthTime(record.endDate);
      if (start === null || end === null) return "invalid";
      if (this.runsOverlapping(start, end) === NO_RUNS) return "ignored";
      const value = parseNumber(record.value);
      const meters = value === null ? null : toMeters(value, record.unit);
      if (meters === null) return "invalid";
      this.addDistance(start, end, meters);
      return "added";
    }

    return "ignored";
  }

  /** One series per run that has at least one point, in order of run start. */
  result(): IngestRunSeries[] {
    const series: IngestRunSeries[] = [];
    for (const run of this.runs) {
      const points = toPoints(run.buckets);
      if (points.length > 0) series.push({ source: "xml", workoutSourceId: run.window.sourceId, points });
    }
    return series;
  }

  /** Runs whose window touches [fromMs, toMs]. Returns the shared NO_RUNS value when there is none. */
  private runsOverlapping(fromMs: number, toMs: number): readonly Run[] {
    const last = upperBound(this.starts, toMs) - 1;
    if (last < 0 || this.maxEnds[last]! < fromMs) return NO_RUNS;

    let found: Run[] | null = null;
    for (let i = last; i >= 0 && this.maxEnds[i]! >= fromMs; i--) {
      const run = this.runs[i]!;
      if (run.window.endMs >= fromMs) (found ??= []).push(run);
    }
    return found ?? NO_RUNS;
  }

  private bucket(run: Run, index: number): Bucket | null {
    if (index < 0 || index >= RUN_SERIES_MAX_POINTS) return null;
    let bucket = run.buckets.get(index);
    if (!bucket) {
      bucket = { hrSum: 0, hrCount: 0, meters: 0, coveredS: 0 };
      run.buckets.set(index, bucket);
    }
    return bucket;
  }
}

function toPoints(buckets: ReadonlyMap<number, Bucket>): RunSeriesPoint[] {
  const points: RunSeriesPoint[] = [];
  for (const index of [...buckets.keys()].sort((a, b) => a - b)) {
    const bucket = buckets.get(index)!;
    const hr = bucket.hrCount > 0 ? Math.round(bucket.hrSum / bucket.hrCount) : null;
    const pace = bucket.meters > 0 ? Math.round((bucket.coveredS / bucket.meters) * 1000) : null;
    const validPace = withinRange(pace, MIN_PACE_S_PER_KM, MAX_PACE_S_PER_KM);
    if (hr === null && validPace === null) continue;
    points.push([index * RUN_SERIES_INTERVAL_S, hr, validPace]);
  }
  return points;
}

/** Index of the first element greater than `value` in a sorted array. */
function upperBound(sorted: readonly number[], value: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (sorted[middle]! <= value) low = middle + 1;
    else high = middle;
  }
  return low;
}

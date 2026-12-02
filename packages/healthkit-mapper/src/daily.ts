import type { IngestDailyMetric } from "@gym-track/contracts";
import { parseNumber, withinRange, type XmlAttributes } from "./attributes";
import { parseHealthDate } from "./dates";
import { HK } from "./identifiers";

/** Sleep stages that count as "asleep". InBed and Awake are ignored. */
const ASLEEP_VALUES: ReadonlySet<string> = new Set([
  "HKCategoryValueSleepAnalysisAsleep",
  "HKCategoryValueSleepAnalysisAsleepUnspecified",
  "HKCategoryValueSleepAnalysisAsleepCore",
  "HKCategoryValueSleepAnalysisAsleepDeep",
  "HKCategoryValueSleepAnalysisAsleepREM",
]);

const MAX_SLEEP_MIN = 24 * 60;

/**
 * What happened to a record given to `add`:
 * - "added": the record was used.
 * - "ignored": not a metric we use, or a value outside the contract range.
 * - "invalid": a metric we use, but its dates or value are broken.
 */
export type AddResult = "added" | "ignored" | "invalid";

interface Mean {
  sum: number;
  count: number;
}

interface Day {
  hrv: Mean;
  restingHr: Mean;
  vo2max: { at: number; value: number } | null;
  /** Asleep intervals [startMs, endMs] that ended on this day. */
  sleep: Array<[number, number]>;
}

/**
 * Builds daily metrics from <Record> elements, one record at a time.
 * Days are the local calendar dates of each record (its own time offset).
 * It keeps only small per-day totals, so it is safe for very large exports.
 */
export class DailyMetricsAggregator {
  private readonly days = new Map<string, Day>();

  add(record: XmlAttributes): AddResult {
    switch (record.type) {
      case HK.hrv:
        return this.addMean(record, "hrv", 1, 500);
      case HK.restingHeartRate:
        return this.addMean(record, "restingHr", 20, 250);
      case HK.vo2max:
        return this.addVo2max(record);
      case HK.sleepAnalysis:
        return this.addSleep(record);
      default:
        return "ignored";
    }
  }

  /** Daily metrics sorted by date. Only days with at least one value are returned. */
  result(): IngestDailyMetric[] {
    const metrics: IngestDailyMetric[] = [];
    for (const [date, day] of this.days) {
      const metric: IngestDailyMetric = {
        date,
        hrvMs: day.hrv.count ? round(day.hrv.sum / day.hrv.count, 1) : null,
        restingHr: day.restingHr.count ? Math.round(day.restingHr.sum / day.restingHr.count) : null,
        sleepMin: day.sleep.length ? Math.min(MAX_SLEEP_MIN, Math.round(mergedLength(day.sleep) / 60_000)) : null,
        vo2max: day.vo2max ? round(day.vo2max.value, 1) : null,
      };
      if (metric.hrvMs !== null || metric.restingHr !== null || metric.sleepMin !== null || metric.vo2max !== null) {
        metrics.push(metric);
      }
    }
    return metrics.sort((a, b) => (a.date < b.date ? -1 : 1));
  }

  private addMean(record: XmlAttributes, field: "hrv" | "restingHr", min: number, max: number): AddResult {
    const start = parseHealthDate(record.startDate);
    const value = parseNumber(record.value);
    if (!start || value === null) return "invalid";
    if (withinRange(value, min, max) === null) return "ignored";

    const mean = this.day(start.localDate)[field];
    mean.sum += value;
    mean.count += 1;
    return "added";
  }

  private addVo2max(record: XmlAttributes): AddResult {
    const start = parseHealthDate(record.startDate);
    const value = parseNumber(record.value);
    if (!start || value === null) return "invalid";
    if (withinRange(value, 10, 100) === null) return "ignored";

    const day = this.day(start.localDate);
    if (!day.vo2max || start.epochMs >= day.vo2max.at) day.vo2max = { at: start.epochMs, value };
    return "added";
  }

  private addSleep(record: XmlAttributes): AddResult {
    if (!record.value || !ASLEEP_VALUES.has(record.value)) return "ignored";
    const start = parseHealthDate(record.startDate);
    const end = parseHealthDate(record.endDate);
    if (!start || !end || end.epochMs <= start.epochMs) return "invalid";

    // A night belongs to the day you wake up.
    this.day(end.localDate).sleep.push([start.epochMs, end.epochMs]);
    return "added";
  }

  private day(date: string): Day {
    let day = this.days.get(date);
    if (!day) {
      day = { hrv: { sum: 0, count: 0 }, restingHr: { sum: 0, count: 0 }, vo2max: null, sleep: [] };
      this.days.set(date, day);
    }
    return day;
  }
}

/** Total length of the union of the intervals, in ms. Overlaps (watch + phone) count once. */
function mergedLength(intervals: ReadonlyArray<readonly [number, number]>): number {
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  let total = 0;
  let [currentStart, currentEnd] = sorted[0]!;
  for (const [start, end] of sorted) {
    if (start > currentEnd) {
      total += currentEnd - currentStart;
      currentStart = start;
      currentEnd = end;
    } else if (end > currentEnd) {
      currentEnd = end;
    }
  }
  return total + (currentEnd - currentStart);
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

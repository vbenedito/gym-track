import type { IngestWorkout } from "@gym-track/contracts";
import { parseNumber, withinRange, type XmlAttributes } from "./attributes";
import { classifyWorkout } from "./classify";
import { parseHealthDate } from "./dates";
import { HK } from "./identifiers";
import { xmlSourceId } from "./source-id";
import { toKcal, toMeters, toSeconds } from "./units";

const MAX_DURATION_S = 7 * 24 * 3600;

/**
 * Map a <Workout> element to an ingest workout.
 *
 * `statistics` are the attributes of its <WorkoutStatistics> children (newer exports).
 * Older exports keep the totals on the <Workout> itself (totalDistance, totalEnergyBurned, duration).
 * Returns null if the workout cannot be used (bad dates, missing type, duration out of range).
 * Optional values outside the contract range become null; nothing is clamped.
 */
export function mapWorkout(workout: XmlAttributes, statistics: readonly XmlAttributes[] = []): IngestWorkout | null {
  const activityType = workout.workoutActivityType;
  const start = parseHealthDate(workout.startDate);
  const end = parseHealthDate(workout.endDate);
  if (!activityType || !start || !end || end.epochMs < start.epochMs) return null;

  const durationS = Math.round(durationSeconds(workout, end.epochMs - start.epochMs));
  if (durationS < 1 || durationS > MAX_DURATION_S) return null;

  const heartRate = statistics.find((s) => s.type === HK.heartRate);
  const distance = statistics.find((s) => s.type === HK.distanceWalkingRunning);
  const energy = statistics.find((s) => s.type === HK.activeEnergy);

  return {
    source: "xml",
    sourceId: xmlSourceId({ activityType, startDate: workout.startDate!, endDate: workout.endDate!, sourceName: workout.sourceName }),
    kind: classifyWorkout(activityType),
    activityType,
    startAt: start.iso,
    endAt: end.iso,
    durationS,
    distanceM: distanceMeters(workout, distance),
    energyKcal: energyKcal(workout, energy),
    avgHr: heartRateBpm(heartRate, "average"),
    maxHr: heartRateBpm(heartRate, "maximum"),
  };
}

function durationSeconds(workout: XmlAttributes, fallbackMs: number): number {
  const value = parseNumber(workout.duration);
  const seconds = value === null ? null : toSeconds(value, workout.durationUnit);
  return seconds ?? fallbackMs / 1000;
}

function distanceMeters(workout: XmlAttributes, statistic: XmlAttributes | undefined): number | null {
  const [value, unit] = statistic ? [statistic.sum, statistic.unit] : [workout.totalDistance, workout.totalDistanceUnit];
  const number = parseNumber(value);
  return withinRange(number === null ? null : roundTo2(toMeters(number, unit)), 0, 1_000_000);
}

function energyKcal(workout: XmlAttributes, statistic: XmlAttributes | undefined): number | null {
  const [value, unit] = statistic ? [statistic.sum, statistic.unit] : [workout.totalEnergyBurned, workout.totalEnergyBurnedUnit];
  const number = parseNumber(value);
  return withinRange(number === null ? null : roundTo2(toKcal(number, unit)), 0, 50_000);
}

function heartRateBpm(statistic: XmlAttributes | undefined, field: "average" | "maximum"): number | null {
  if (!statistic || statistic.unit !== "count/min") return null;
  const value = parseNumber(statistic[field]);
  return withinRange(value === null ? null : Math.round(value), 20, 250);
}

/** Round to 2 decimals, so unit conversions do not leave noise like 8050.000000000001. */
function roundTo2(value: number | null): number | null {
  return value === null ? null : Math.round(value * 100) / 100;
}

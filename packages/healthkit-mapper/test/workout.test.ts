import { describe, expect, it } from "vitest";
import { ingestWorkoutSchema } from "@gym-track/contracts";
import { mapWorkout, type XmlAttributes } from "../src";

const base: XmlAttributes = {
  workoutActivityType: "HKWorkoutActivityTypeRunning",
  sourceName: "Test Watch",
  startDate: "2026-11-30 06:00:00 -0300",
  endDate: "2026-11-30 06:45:00 -0300",
};

const stat = (type: string, fields: Record<string, string>): XmlAttributes => ({ type, ...fields });
const hrStat = stat("HKQuantityTypeIdentifierHeartRate", { average: "151.6", maximum: "178", unit: "count/min" });
const distanceStat = (sum: string, unit: string) => stat("HKQuantityTypeIdentifierDistanceWalkingRunning", { sum, unit });
const energyStat = (sum: string, unit: string) => stat("HKQuantityTypeIdentifierActiveEnergyBurned", { sum, unit });

describe("mapWorkout (newer exports, with WorkoutStatistics)", () => {
  it("maps a run and validates against the contract", () => {
    const workout = mapWorkout({ ...base, duration: "44.9", durationUnit: "min" }, [hrStat, distanceStat("8.05", "km"), energyStat("560", "kcal")]);
    expect(workout).toMatchObject({
      source: "xml",
      kind: "run",
      activityType: "HKWorkoutActivityTypeRunning",
      startAt: "2026-11-30T06:00:00-03:00",
      endAt: "2026-11-30T06:45:00-03:00",
      durationS: 2694,
      distanceM: 8050,
      energyKcal: 560,
      avgHr: 152,
      maxHr: 178,
    });
    expect(ingestWorkoutSchema.safeParse(workout).success).toBe(true);
  });

  it("converts miles, meters and kilojoules", () => {
    expect(mapWorkout(base, [distanceStat("5", "mi")])?.distanceM).toBeCloseTo(8046.72, 2);
    expect(mapWorkout(base, [distanceStat("8000", "m")])?.distanceM).toBe(8000);
    expect(mapWorkout(base, [energyStat("2092", "kJ")])?.energyKcal).toBeCloseTo(500, 1);
  });

  it("uses end - start when the duration attribute is missing", () => {
    expect(mapWorkout(base)?.durationS).toBe(2700);
  });

  it("gives null for missing statistics and unknown units", () => {
    const workout = mapWorkout(base, [distanceStat("5", "furlong"), energyStat("5", "BTU")]);
    expect(workout).toMatchObject({ distanceM: null, energyKcal: null, avgHr: null, maxHr: null });
  });

  it("sets out-of-range values to null instead of clamping them", () => {
    const workout = mapWorkout(base, [
      stat("HKQuantityTypeIdentifierHeartRate", { average: "10", maximum: "300", unit: "count/min" }),
      distanceStat("5000", "km"),
      energyStat("-4", "kcal"),
    ]);
    expect(workout).toMatchObject({ avgHr: null, maxHr: null, distanceM: null, energyKcal: null });
    expect(ingestWorkoutSchema.safeParse(workout).success).toBe(true);
  });

  it("ignores heart rate statistics in another unit", () => {
    const workout = mapWorkout(base, [stat("HKQuantityTypeIdentifierHeartRate", { average: "150", maximum: "170", unit: "Hz" })]);
    expect(workout?.avgHr).toBeNull();
  });
});

describe("mapWorkout (older exports, totals on the Workout)", () => {
  it("reads duration, totalDistance and totalEnergyBurned", () => {
    const workout = mapWorkout({
      ...base,
      workoutActivityType: "HKWorkoutActivityTypeTraditionalStrengthTraining",
      duration: "50.5",
      durationUnit: "min",
      totalDistance: "1.5",
      totalDistanceUnit: "km",
      totalEnergyBurned: "300",
      totalEnergyBurnedUnit: "Cal",
    });
    expect(workout).toMatchObject({ kind: "gym", durationS: 3030, distanceM: 1500, energyKcal: 300, avgHr: null });
    expect(ingestWorkoutSchema.safeParse(workout).success).toBe(true);
  });

  it("falls back to end - start for an unknown duration unit", () => {
    expect(mapWorkout({ ...base, duration: "5", durationUnit: "fortnight" })?.durationS).toBe(2700);
  });
});

describe("mapWorkout (broken workouts)", () => {
  it.each([
    ["no activity type", { ...base, workoutActivityType: undefined }],
    ["bad start date", { ...base, startDate: "yesterday" }],
    ["end before start", { ...base, endDate: "2026-11-30 05:00:00 -0300" }],
    ["zero duration", { ...base, endDate: base.startDate }],
    ["longer than 7 days", { ...base, endDate: "2026-12-10 06:00:00 -0300" }],
  ])("returns null for %s", (_name, attributes) => {
    expect(mapWorkout(attributes as XmlAttributes)).toBeNull();
  });

  it("gives the same id for the same workout and different ids for different ones", () => {
    const a = mapWorkout(base);
    expect(mapWorkout({ ...base })?.sourceId).toBe(a?.sourceId);
    expect(mapWorkout({ ...base, sourceName: "Test Phone" })?.sourceId).not.toBe(a?.sourceId);
  });

  it("gives the same id when the same instant is written with another time-zone offset", () => {
    const utc = { ...base, startDate: "2026-11-30 09:00:00 +0000", endDate: "2026-11-30 09:45:00 +0000" };
    expect(mapWorkout(utc)?.sourceId).toBe(mapWorkout(base)?.sourceId);
  });
});

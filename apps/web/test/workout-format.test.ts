import { describe, expect, it } from "vitest";
import { activityKey, formatDuration, humanizeActivityType } from "@/lib/workout-format";

describe("humanizeActivityType", () => {
  it.each([
    ["HKWorkoutActivityTypeTraditionalStrengthTraining", "Traditional strength training"],
    ["HKWorkoutActivityTypeRunning", "Running"],
    ["HKWorkoutActivityTypeHighIntensityIntervalTraining", "High intensity interval training"],
    ["HKWorkoutActivityTypeCrossCountrySkiing", "Cross country skiing"],
    ["Pilates", "Pilates"],
    ["HKWorkoutActivityType", "HKWorkoutActivityType"],
  ])("%s -> %s", (input, expected) => {
    expect(humanizeActivityType(input)).toBe(expected);
  });
});

describe("activityKey", () => {
  it("maps known HealthKit types to i18n keys", () => {
    expect(activityKey("HKWorkoutActivityTypeRunning")).toBe("running");
    expect(activityKey("HKWorkoutActivityTypeTraditionalStrengthTraining")).toBe("traditionalStrengthTraining");
    expect(activityKey("HKWorkoutActivityTypeHighIntensityIntervalTraining")).toBe("highIntensityIntervalTraining");
  });

  it("returns null for unknown types", () => {
    expect(activityKey("HKWorkoutActivityTypeCurling")).toBeNull();
    expect(activityKey("constructor")).toBeNull();
  });
});

describe("formatDuration", () => {
  it("uses whole minutes under one hour", () => {
    expect(formatDuration(2700)).toEqual({ kind: "minutes", minutes: 45 });
    expect(formatDuration(20)).toEqual({ kind: "minutes", minutes: 1 });
    expect(formatDuration(3599)).toEqual({ kind: "minutes", minutes: 59 });
  });

  it("uses h:mm:ss from one hour", () => {
    expect(formatDuration(3600)).toEqual({ kind: "clock", text: "1:00:00" });
    expect(formatDuration(3909)).toEqual({ kind: "clock", text: "1:05:09" });
  });
});

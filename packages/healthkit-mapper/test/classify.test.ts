import { describe, expect, it } from "vitest";
import { classifyWorkout } from "../src";

describe("classifyWorkout", () => {
  it("classifies running as run", () => {
    expect(classifyWorkout("HKWorkoutActivityTypeRunning")).toBe("run");
  });

  it.each([
    "HKWorkoutActivityTypeTraditionalStrengthTraining",
    "HKWorkoutActivityTypeFunctionalStrengthTraining",
    "HKWorkoutActivityTypeCrossTraining",
    "HKWorkoutActivityTypeHighIntensityIntervalTraining",
    "HKWorkoutActivityTypeCoreTraining",
  ])("classifies %s as gym", (type) => {
    expect(classifyWorkout(type)).toBe("gym");
  });

  it.each(["HKWorkoutActivityTypeTennis", "HKWorkoutActivityTypeWalking", "HKWorkoutActivityTypeCycling", "Something", ""])(
    "classifies %j as other",
    (type) => {
      expect(classifyWorkout(type)).toBe("other");
    },
  );
});

import type { WorkoutKind } from "@gym-track/contracts";

const RUN_TYPES: ReadonlySet<string> = new Set(["HKWorkoutActivityTypeRunning"]);

const GYM_TYPES: ReadonlySet<string> = new Set([
  "HKWorkoutActivityTypeTraditionalStrengthTraining",
  "HKWorkoutActivityTypeFunctionalStrengthTraining",
  "HKWorkoutActivityTypeCrossTraining",
  "HKWorkoutActivityTypeHighIntensityIntervalTraining",
  "HKWorkoutActivityTypeCoreTraining",
]);

/** Map a HealthKit workout activity type to the app's workout kind. Unknown types are "other". */
export function classifyWorkout(activityType: string): WorkoutKind {
  if (RUN_TYPES.has(activityType)) return "run";
  if (GYM_TYPES.has(activityType)) return "gym";
  return "other";
}

/** Activity types that have a translation in `workouts.activity.*`. */
export const KNOWN_ACTIVITY_KEYS = [
  "running",
  "walking",
  "hiking",
  "cycling",
  "swimming",
  "traditionalStrengthTraining",
  "functionalStrengthTraining",
  "highIntensityIntervalTraining",
  "tennis",
  "yoga",
  "elliptical",
  "rowing",
] as const;
export type KnownActivityKey = (typeof KNOWN_ACTIVITY_KEYS)[number];

const PREFIX = "HKWorkoutActivityType";

/** "HKWorkoutActivityTypeTraditionalStrengthTraining" -> "TraditionalStrengthTraining". */
function stripPrefix(activityType: string): string {
  return activityType.startsWith(PREFIX) ? activityType.slice(PREFIX.length) : activityType;
}

/** The i18n key of an activity type (e.g. "traditionalStrengthTraining"), or null if we have no translation. */
export function activityKey(activityType: string): KnownActivityKey | null {
  const name = stripPrefix(activityType);
  const key = name.charAt(0).toLowerCase() + name.slice(1);
  return (KNOWN_ACTIVITY_KEYS as readonly string[]).includes(key) ? (key as KnownActivityKey) : null;
}

/** Fallback label: "HKWorkoutActivityTypeTraditionalStrengthTraining" -> "Traditional strength training". */
export function humanizeActivityType(activityType: string): string {
  const words = stripPrefix(activityType)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .trim()
    .toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : activityType;
}

export type FormattedDuration = { kind: "clock"; text: string } | { kind: "minutes"; minutes: number };

/** Under one hour: whole minutes, rounded down (at least 1). From one hour on: "h:mm:ss". */
export function formatDuration(totalSeconds: number): FormattedDuration {
  const total = Math.max(0, Math.round(totalSeconds));
  if (total < 3600) return { kind: "minutes", minutes: Math.max(1, Math.floor(total / 60)) };
  const pad = (n: number) => String(n).padStart(2, "0");
  return { kind: "clock", text: `${Math.floor(total / 3600)}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}` };
}

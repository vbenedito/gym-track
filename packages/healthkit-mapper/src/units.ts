const METERS_PER_MILE = 1609.344;
const KJ_PER_KCAL = 4.184;

/** Convert a distance to meters. Returns null for an unknown unit. */
export function toMeters(value: number, unit: string | undefined): number | null {
  switch (unit) {
    case "m":
      return value;
    case "km":
      return value * 1000;
    case "mi":
      return value * METERS_PER_MILE;
    default:
      return null;
  }
}

/** Convert energy to kilocalories. Apple writes "Cal" for kilocalories. Returns null for an unknown unit. */
export function toKcal(value: number, unit: string | undefined): number | null {
  switch (unit) {
    case "kcal":
    case "Cal":
      return value;
    case "kJ":
      return value / KJ_PER_KCAL;
    default:
      return null;
  }
}

/** Convert a duration to seconds. Returns null for an unknown unit. */
export function toSeconds(value: number, unit: string | undefined): number | null {
  switch (unit) {
    case "s":
    case "sec":
      return value;
    case "min":
      return value * 60;
    case "hr":
    case "h":
      return value * 3600;
    default:
      return null;
  }
}

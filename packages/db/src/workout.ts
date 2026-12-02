import { workoutKindSchema, type WorkoutKind } from "@gym-track/contracts";
import type { Database } from "./database.types";

export type WorkoutRow = Database["public"]["Tables"]["workouts"]["Row"];

/** What the dashboard needs to list a workout. */
export type WorkoutSummary = {
  id: string;
  kind: WorkoutKind;
  activityType: string;
  startAt: string;
  durationS: number;
  distanceM: number | null;
  avgHr: number | null;
};

/** The columns a summary needs. A full WorkoutRow fits, so a query can select just these. */
export type WorkoutSummaryRow = Pick<
  WorkoutRow,
  "id" | "kind" | "activity_type" | "start_at" | "duration_s" | "distance_m" | "avg_hr"
>;

/** Maps a database row (snake_case) to a camelCase summary. Throws if `kind` is not a known kind. */
export function toWorkoutSummary(row: WorkoutSummaryRow & Partial<WorkoutRow>): WorkoutSummary {
  return {
    id: row.id,
    kind: workoutKindSchema.parse(row.kind),
    activityType: row.activity_type,
    startAt: row.start_at,
    durationS: row.duration_s,
    distanceM: row.distance_m,
    avgHr: row.avg_hr,
  };
}

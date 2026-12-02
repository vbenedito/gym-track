import "server-only";
import { toWorkoutSummary, type WorkoutSummary } from "@gym-track/db";
import type { SupabaseServerClient } from "@/lib/supabase/server";

/** The latest workouts of the signed-in user (row-level security limits the rows to their own). */
export async function getRecentWorkouts(supabase: SupabaseServerClient, limit = 20): Promise<WorkoutSummary[]> {
  const { data, error } = await supabase
    .from("workouts")
    .select("id, kind, activity_type, start_at, duration_s, distance_m, avg_hr")
    .order("start_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Failed to load workouts: ${error.message}`);
  return data.map(toWorkoutSummary);
}

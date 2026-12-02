import { describe, expect, it } from "vitest";
import { toWorkoutSummary, type WorkoutRow } from "../src";

const row: WorkoutRow = {
  id: "0b5f7c1e-8a2d-4e63-9c41-5d7e2f9a1b30",
  user_id: "6f1c2a8e-3b5d-4c7e-9f10-2a3b4c5d6e7f",
  source: "xml",
  source_id: "abc123",
  kind: "run",
  activity_type: "HKWorkoutActivityTypeRunning",
  start_at: "2026-11-01T11:00:00+00:00",
  end_at: "2026-11-01T11:30:00+00:00",
  duration_s: 1800,
  distance_m: 5000,
  energy_kcal: 300,
  avg_hr: 150,
  max_hr: 170,
  created_at: "2026-12-02T10:00:00+00:00",
  updated_at: "2026-12-02T10:00:00+00:00",
};

describe("toWorkoutSummary", () => {
  it("maps a row to a camelCase summary and drops the other columns", () => {
    expect(toWorkoutSummary(row)).toEqual({
      id: "0b5f7c1e-8a2d-4e63-9c41-5d7e2f9a1b30",
      kind: "run",
      activityType: "HKWorkoutActivityTypeRunning",
      startAt: "2026-11-01T11:00:00+00:00",
      durationS: 1800,
      distanceM: 5000,
      avgHr: 150,
    });
  });

  it("keeps null distance and heart rate", () => {
    expect(
      toWorkoutSummary({ ...row, kind: "gym", distance_m: null, avg_hr: null, max_hr: null }),
    ).toMatchObject({ kind: "gym", distanceM: null, avgHr: null });
  });

  it("throws on an unknown kind", () => {
    expect(() => toWorkoutSummary({ ...row, kind: "swim" })).toThrow();
  });
});

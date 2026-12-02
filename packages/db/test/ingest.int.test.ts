import { createClient } from "@supabase/supabase-js";
import {
  CONSENT_VERSION,
  ingestResponseSchema,
  type IngestRequestInput,
  type IngestResponse,
} from "@gym-track/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database, Json } from "../src";
import { admin, clientOptions, createSignedInUser, env, type TestUser } from "./users";

/**
 * Proves the health ingest tables and ingest_batch() with two real users against a local Supabase.
 * All data is synthetic. Users are deleted at the end (their rows go with them: on delete cascade).
 */

const run = {
  source: "xml",
  sourceId: "run-1",
  kind: "run",
  activityType: "HKWorkoutActivityTypeRunning",
  startAt: "2026-11-01T08:00:00-03:00",
  endAt: "2026-11-01T08:30:00-03:00",
  durationS: 1800,
  distanceM: 5000,
  energyKcal: 300,
  avgHr: 150,
  maxHr: 170,
} as const;

const gym = {
  source: "xml",
  sourceId: "gym-1",
  kind: "gym",
  activityType: "HKWorkoutActivityTypeTraditionalStrengthTraining",
  startAt: "2026-11-02T08:00:00-03:00",
  endAt: "2026-11-02T09:00:00-03:00",
  durationS: 3600,
  distanceM: null,
  energyKcal: null,
  avgHr: null,
  maxHr: null,
} as const;

function fullPayload(): IngestRequestInput {
  return {
    workouts: [run, gym],
    dailyMetrics: [{ date: "2026-11-01", hrvMs: 55.5, restingHr: 52, sleepMin: 420, vo2max: null }],
    series: [
      { source: "xml", workoutSourceId: "run-1", points: [[0, 140, 360], [30, 150, 355]] },
      // The run is not stored, and a series is only kept for runs.
      { source: "xml", workoutSourceId: "missing-run", points: [[0, 140, 360]] },
      { source: "xml", workoutSourceId: "gym-1", points: [[0, 100, null]] },
    ],
  };
}

type Client = TestUser["client"];

async function ingest(client: Client, payload: IngestRequestInput) {
  // The payload was validated by the contract in the API. Here we send it as plain JSON.
  const { data, error } = await client.rpc("ingest_batch", { payload: payload as unknown as Json });
  return { data: error ? null : (ingestResponseSchema.parse(data) as IngestResponse), error };
}

async function giveConsent(user: TestUser) {
  const { error } = await user.client.from("profiles").update({ consent_version: CONSENT_VERSION }).eq("user_id", user.id);
  if (error) throw error;
}

const counts = (inserted: number, updated: number, skipped: number) => ({ inserted, updated, skipped });

let userA: TestUser;
let userB: TestUser;
let userC: TestUser; // never gives consent

beforeAll(async () => {
  [userA, userB, userC] = await Promise.all([createSignedInUser(), createSignedInUser(), createSignedInUser()]);
  await giveConsent(userA);
  await giveConsent(userB);
});

afterAll(async () => {
  for (const user of [userA, userB, userC]) {
    if (user) await admin.auth.admin.deleteUser(user.id);
  }
});

describe("ingest: consent and authentication", () => {
  it("fails without consent and stores nothing", async () => {
    const { data, error } = await ingest(userC.client, fullPayload());
    expect(data).toBeNull();
    expect(error?.code).toBe("42501");

    const { data: rows } = await admin.from("workouts").select("id").eq("user_id", userC.id);
    expect(rows).toEqual([]);
  });

  it("can't insert rows directly without consent", async () => {
    const { error } = await userC.client.from("daily_metrics").insert({ user_id: userC.id, date: "2026-11-01", vo2max: 40 });
    expect(error).not.toBeNull();
  });

  it("fails for an anonymous client", async () => {
    const anon = createClient<Database>(env.url, env.publishableKey, clientOptions);
    const { data, error } = await anon.rpc("ingest_batch", { payload: { workouts: [] } });
    expect(data).toBeNull();
    expect(error).not.toBeNull();
  });

  it("rejects a payload that is not an object", async () => {
    const { error } = await userA.client.rpc("ingest_batch", { payload: [1] });
    expect(error?.code).toBe("22023");
  });
});

describe("ingest: counts and idempotence", () => {
  it("inserts everything the first time, and skips series without a stored run", async () => {
    const { data, error } = await ingest(userA.client, fullPayload());
    expect(error).toBeNull();
    expect(data).toEqual({
      workouts: counts(2, 0, 0),
      dailyMetrics: counts(1, 0, 0),
      series: counts(1, 0, 2),
    });
  });

  it("skips everything when the same payload is sent again", async () => {
    const { data, error } = await ingest(userA.client, fullPayload());
    expect(error).toBeNull();
    expect(data).toEqual({
      workouts: counts(0, 0, 2),
      dailyMetrics: counts(0, 0, 1),
      series: counts(0, 0, 3),
    });
  });

  it("counts one update when one field changes, and keeps updated_at for unchanged rows", async () => {
    const payload = fullPayload();
    payload.workouts![0] = { ...run, avgHr: 151 };

    const { data, error } = await ingest(userA.client, payload);
    expect(error).toBeNull();
    expect(data?.workouts).toEqual(counts(0, 1, 1));
    expect(data?.dailyMetrics).toEqual(counts(0, 0, 1));

    const { data: rows } = await userA.client.from("workouts").select("source_id, avg_hr, created_at, updated_at");
    const changed = rows?.find((r) => r.source_id === "run-1");
    const unchanged = rows?.find((r) => r.source_id === "gym-1");
    expect(changed?.avg_hr).toBe(151);
    expect(new Date(changed!.updated_at).getTime()).toBeGreaterThan(new Date(changed!.created_at).getTime());
    expect(unchanged?.updated_at).toBe(unchanged?.created_at);
  });

  it("updates a series when its points change", async () => {
    const { data } = await ingest(userA.client, {
      series: [{ source: "xml", workoutSourceId: "run-1", points: [[0, 141, 360]] }],
    });
    expect(data?.series).toEqual(counts(0, 1, 0));
  });

  it("never stores a series for a gym workout", async () => {
    const { data: gymRow } = await userA.client.from("workouts").select("id").eq("source_id", "gym-1").single();
    const { data: series } = await userA.client.from("workout_series").select("workout_id").eq("workout_id", gymRow!.id);
    expect(series).toEqual([]);
  });
});

describe("ingest: row-level security", () => {
  it("user A reads their own rows", async () => {
    const workouts = await userA.client.from("workouts").select("source_id").order("source_id");
    expect(workouts.data).toEqual([{ source_id: "gym-1" }, { source_id: "run-1" }]);
    expect((await userA.client.from("daily_metrics").select("date")).data).toEqual([{ date: "2026-11-01" }]);
    expect((await userA.client.from("workout_series").select("workout_id")).data).toHaveLength(1);
  });

  it("user B sees none of user A's rows", async () => {
    for (const table of ["workouts", "workout_series", "daily_metrics"] as const) {
      const { data, error } = await userB.client.from(table).select("*");
      expect(error).toBeNull();
      expect(data).toEqual([]);
    }
  });

  it("user B can ingest the same source ids without touching user A's rows", async () => {
    const { data, error } = await ingest(userB.client, fullPayload());
    expect(error).toBeNull();
    expect(data?.workouts).toEqual(counts(2, 0, 0));

    const { data: aRun } = await admin.from("workouts").select("avg_hr").eq("user_id", userA.id).eq("source_id", "run-1").single();
    expect(aRun?.avg_hr).toBe(151);
  });

  it("takes user_id from the session, not from the payload", async () => {
    const payload = { workouts: [{ ...run, sourceId: "spoof-1", user_id: userB.id }] } as unknown as IngestRequestInput;
    const { error } = await ingest(userA.client, payload);
    expect(error).toBeNull();

    const { data } = await admin.from("workouts").select("user_id").eq("source_id", "spoof-1");
    expect(data).toEqual([{ user_id: userA.id }]);
  });

  it("user A can't update user B's workout", async () => {
    const { data } = await userA.client
      .from("workouts")
      .update({ kind: "other" })
      .eq("user_id", userB.id)
      .select();
    expect(data ?? []).toEqual([]);

    const { data: bRows } = await admin.from("workouts").select("kind").eq("user_id", userB.id).eq("source_id", "run-1").single();
    expect(bRows?.kind).toBe("run");
  });

  it("user A can't set user_id (update or insert)", async () => {
    const update = await userA.client.from("workouts").update({ user_id: userB.id }).eq("source_id", "gym-1");
    expect(update.error).not.toBeNull();

    const insert = await userA.client.from("daily_metrics").insert({ user_id: userB.id, date: "2026-11-09", vo2max: 40 });
    expect(insert.error).not.toBeNull();

    const { data } = await admin.from("daily_metrics").select("date").eq("user_id", userB.id).eq("date", "2026-11-09");
    expect(data).toEqual([]);
  });

  it("users can't delete rows", async () => {
    const { error } = await userA.client.from("workouts").delete().eq("source_id", "gym-1");
    expect(error).not.toBeNull();
  });

  it("an anonymous client can't read rows", async () => {
    const anon = createClient<Database>(env.url, env.publishableKey, clientOptions);
    const { data, error } = await anon.from("workouts").select("*");
    expect(data ?? []).toEqual([]);
    expect(error).not.toBeNull();
  });
});

describe("ingest: consent withdrawn", () => {
  it("keeps the data readable but blocks new ingest, even for existing rows", async () => {
    const { error: withdrawError } = await userB.client.from("profiles").update({ consent_version: null }).eq("user_id", userB.id);
    expect(withdrawError).toBeNull();

    const { data, error } = await ingest(userB.client, fullPayload());
    expect(data).toBeNull();
    expect(error?.code).toBe("42501");

    const { data: rows } = await userB.client.from("workouts").select("id");
    expect(rows).toHaveLength(2);
  });
});

describe("ingest: constraints", () => {
  it("saves nothing when one item breaks a constraint", async () => {
    const bad = { ...run, sourceId: "bad-1", endAt: "2026-11-01T07:00:00-03:00" };
    const { error } = await ingest(userA.client, { workouts: [{ ...run, sourceId: "ok-1" }, bad] });
    expect(error).not.toBeNull();

    const { data } = await admin.from("workouts").select("source_id").eq("user_id", userA.id).in("source_id", ["ok-1", "bad-1"]);
    expect(data).toEqual([]);
  });

  it("rejects an empty series and a daily metric without values", async () => {
    const emptySeries = await ingest(userA.client, { series: [{ source: "xml", workoutSourceId: "run-1", points: [] }] });
    expect(emptySeries.error).not.toBeNull();

    const emptyMetric = await ingest(userA.client, {
      dailyMetrics: [{ date: "2026-11-05", hrvMs: null, restingHr: null, sleepMin: null, vo2max: null }],
    });
    expect(emptyMetric.error).not.toBeNull();
  });
});

describe("ingest: account deletion", () => {
  it("deleting the auth user deletes workouts, series and daily metrics (on delete cascade)", async () => {
    const user = await createSignedInUser();
    await giveConsent(user);
    const { error } = await ingest(user.client, fullPayload());
    expect(error).toBeNull();

    await admin.auth.admin.deleteUser(user.id);

    for (const table of ["workouts", "workout_series", "daily_metrics"] as const) {
      const { data } = await admin.from(table).select("user_id").eq("user_id", user.id);
      expect(data).toEqual([]);
    }
  });
});

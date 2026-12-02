import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { CONSENT_VERSION } from "@gym-track/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../src";
import { readLocalSupabaseEnv } from "./env";

/**
 * Proves the profiles RLS rules with two real users against a local Supabase.
 * Users are synthetic and deleted at the end. No real data is used.
 */

const env = readLocalSupabaseEnv();
const clientOptions = { auth: { persistSession: false, autoRefreshToken: false } };

const admin = createClient<Database>(env.url, env.secretKey, clientOptions);

type TestUser = { id: string; client: SupabaseClient<Database> };

async function createSignedInUser(metadata: Record<string, string>): Promise<TestUser> {
  const email = `rls-${randomUUID()}@example.test`;
  const password = `pw-${randomUUID()}`;

  // Password sign-in is only a test shortcut. The product uses magic links.
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: metadata,
  });
  if (createError) throw createError;

  const client = createClient<Database>(env.url, env.publishableKey, clientOptions);
  const { error: signInError } = await client.auth.signInWithPassword({ email, password });
  if (signInError) throw signInError;

  return { id: created.user.id, client };
}

let userA: TestUser;
let userB: TestUser;

beforeAll(async () => {
  userA = await createSignedInUser({ locale: "pt-BR", timezone: "America/Sao_Paulo" });
  userB = await createSignedInUser({ locale: "en", timezone: "Europe/Lisbon" });
});

afterAll(async () => {
  for (const user of [userA, userB]) {
    if (user) await admin.auth.admin.deleteUser(user.id);
  }
});

describe("profiles: created on sign-up", () => {
  it("stores the locale and timezone from sign-up metadata", async () => {
    const { data, error } = await userA.client.from("profiles").select("*").eq("user_id", userA.id).single();
    expect(error).toBeNull();
    expect(data).toMatchObject({ locale: "pt-BR", timezone: "America/Sao_Paulo", consent_at: null, consent_version: null });
  });

  it("falls back to safe defaults for invalid metadata", async () => {
    const user = await createSignedInUser({ locale: "xx", timezone: "Not/AZone" });
    try {
      const { data } = await user.client.from("profiles").select("locale, timezone").single();
      expect(data).toEqual({ locale: "en", timezone: "UTC" });
    } finally {
      await admin.auth.admin.deleteUser(user.id);
    }
  });
});

describe("profiles: row-level security", () => {
  it("user A reads only their own profile", async () => {
    const { data, error } = await userA.client.from("profiles").select("user_id");
    expect(error).toBeNull();
    expect(data).toEqual([{ user_id: userA.id }]);
  });

  it("user A can't read user B's profile", async () => {
    const { data, error } = await userA.client.from("profiles").select("*").eq("user_id", userB.id);
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("user A can't update user B's profile", async () => {
    const { data } = await userA.client
      .from("profiles")
      .update({ locale: "pt-BR" })
      .eq("user_id", userB.id)
      .select();
    expect(data ?? []).toEqual([]);

    const { data: bProfile } = await admin.from("profiles").select("locale").eq("user_id", userB.id).single();
    expect(bProfile?.locale).toBe("en");
  });

  it("user A can't insert or delete profile rows", async () => {
    const insert = await userA.client.from("profiles").insert({ user_id: userA.id });
    expect(insert.error).not.toBeNull();

    const del = await userA.client.from("profiles").delete().eq("user_id", userA.id);
    expect(del.error).not.toBeNull();
  });

  it("an anonymous client can't read any profile", async () => {
    const anon = createClient<Database>(env.url, env.publishableKey, clientOptions);
    const { data, error } = await anon.from("profiles").select("*");
    expect(data ?? []).toEqual([]);
    expect(error).not.toBeNull();
  });
});

describe("profiles: preferences and consent", () => {
  it("user A can update their own timezone", async () => {
    const { data, error } = await userA.client
      .from("profiles")
      .update({ timezone: "America/Recife" })
      .eq("user_id", userA.id)
      .select("timezone")
      .single();
    expect(error).toBeNull();
    expect(data?.timezone).toBe("America/Recife");
  });

  it("rejects an unknown timezone", async () => {
    const { error } = await userA.client.from("profiles").update({ timezone: "Nope/Nope" }).eq("user_id", userA.id);
    expect(error).not.toBeNull();
  });

  it("user A can't write consent_at directly", async () => {
    const { error } = await userA.client
      .from("profiles")
      .update({ consent_at: "2000-01-01T00:00:00Z" })
      .eq("user_id", userA.id);
    expect(error).not.toBeNull();
  });

  it("giving consent stores the server time and the version", async () => {
    const before = await userA.client.rpc("has_consent");
    expect(before.data).toBe(false);

    const startedAt = Date.now();
    const { data, error } = await userA.client
      .from("profiles")
      .update({ consent_version: CONSENT_VERSION })
      .eq("user_id", userA.id)
      .select("consent_at, consent_version")
      .single();
    expect(error).toBeNull();
    expect(data?.consent_version).toBe(CONSENT_VERSION);
    expect(data?.consent_at).not.toBeNull();
    // Server clock, within a generous margin for container clock skew.
    expect(Math.abs(new Date(data!.consent_at!).getTime() - startedAt)).toBeLessThan(60_000);

    const after = await userA.client.rpc("has_consent");
    expect(after.data).toBe(true);
  });

  it("user B's consent is not affected by user A", async () => {
    const { data } = await userB.client.rpc("has_consent");
    expect(data).toBe(false);
  });

  it("withdrawing consent clears consent_at", async () => {
    const { data } = await userA.client
      .from("profiles")
      .update({ consent_version: null })
      .eq("user_id", userA.id)
      .select("consent_at, consent_version")
      .single();
    expect(data).toEqual({ consent_at: null, consent_version: null });
  });
});

describe("profiles: account deletion", () => {
  it("deleting the auth user deletes the profile (on delete cascade)", async () => {
    const user = await createSignedInUser({ locale: "en", timezone: "UTC" });
    await admin.auth.admin.deleteUser(user.id);
    const { data } = await admin.from("profiles").select("user_id").eq("user_id", user.id);
    expect(data).toEqual([]);
  });
});

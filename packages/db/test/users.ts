import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../src";
import { readLocalSupabaseEnv } from "./env";

/** Helpers to create synthetic, signed-in users against the local Supabase stack. */

export const env = readLocalSupabaseEnv();
export const clientOptions = { auth: { persistSession: false, autoRefreshToken: false } };

/** Service-role client. It bypasses RLS, so only use it to set up and to check results. */
export const admin = createClient<Database>(env.url, env.secretKey, clientOptions);

export type TestUser = { id: string; client: SupabaseClient<Database> };

export async function createSignedInUser(metadata: Record<string, string> = {}): Promise<TestUser> {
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

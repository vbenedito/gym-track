import "server-only";
import { hasValidConsent, type Profile } from "@gym-track/contracts";
import { toProfile } from "@gym-track/db";
import { redirect } from "next/navigation";
import { resolveRedirect, type AccessState } from "@/lib/access";
import { createSupabaseServerClient, type SupabaseServerClient } from "@/lib/supabase/server";

export type SessionProfile = {
  userId: string;
  email: string | null;
  profile: Profile | null;
};

/** The signed-in user and their profile, or null when signed out. */
export async function getSessionProfile(client?: SupabaseServerClient): Promise<SessionProfile | null> {
  const supabase = client ?? (await createSupabaseServerClient());

  const { data: auth } = await supabase.auth.getClaims();
  const userId = auth?.claims?.sub;
  if (!userId) return null;

  const { data: row, error } = await supabase.from("profiles").select("*").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(`Failed to load profile: ${error.message}`);

  return {
    userId,
    email: typeof auth.claims.email === "string" ? auth.claims.email : null,
    profile: row ? toProfile(row) : null,
  };
}

export function accessStateOf(session: SessionProfile | null): AccessState {
  if (!session) return { signedIn: false };
  return { signedIn: true, consent: hasValidConsent(session.profile) ? "valid" : "missing" };
}

/**
 * Server-side guard for a page. Redirects when the user may not see `pathname`
 * (signed out, or no valid consent for app pages) and returns the session otherwise.
 */
export async function guardPage(pathname: string): Promise<SessionProfile | null> {
  const session = await getSessionProfile();
  const target = resolveRedirect(pathname, accessStateOf(session));
  if (target) redirect(target);
  return session;
}

/**
 * For data endpoints (e.g. the future /api/ingest): returns the user only when they
 * gave valid consent. The database enforces the same rule with public.has_consent().
 */
export async function requireConsentedUser(): Promise<SessionProfile | null> {
  const session = await getSessionProfile();
  return session && hasValidConsent(session.profile) ? session : null;
}

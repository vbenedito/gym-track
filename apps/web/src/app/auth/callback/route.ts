import { hasValidConsent } from "@gym-track/contracts";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { LOCALE_COOKIE, LOCALE_COOKIE_MAX_AGE } from "@/i18n/config";
import { ROUTES } from "@/lib/access";
import { getSessionProfile } from "@/lib/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Magic link landing route (PKCE flow): exchanges the one-time code for a session,
 * syncs the UI language with the profile, then sends the user to consent or the dashboard.
 */
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const failed = () => NextResponse.redirect(new URL(`${ROUTES.login}?error=link`, request.url));

  if (!code) return failed();

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    console.error("exchangeCodeForSession failed", { status: error.status, code: error.code });
    return failed();
  }

  const session = await getSessionProfile(supabase);
  if (session?.profile) {
    (await cookies()).set(LOCALE_COOKIE, session.profile.locale, {
      path: "/",
      maxAge: LOCALE_COOKIE_MAX_AGE,
      sameSite: "lax",
    });
  }

  const next = hasValidConsent(session?.profile) ? ROUTES.dashboard : ROUTES.consent;
  return NextResponse.redirect(new URL(next, request.url));
}

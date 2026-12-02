/**
 * Route access rules, as a pure function so they are easy to test.
 *
 * - Signed-out users can only see /login and public pages.
 * - Signed-in users without valid consent can only see /consent (and public pages).
 * - Signed-in users with valid consent go to the app; /login and /consent send them to the dashboard.
 *
 * `consent: "unknown"` is used by the proxy, which does not query the database.
 * Pages call this again with the real consent state, so the dashboard never relies on the proxy alone.
 */

export const ROUTES = {
  home: "/",
  login: "/login",
  consent: "/consent",
  import: "/import",
  dashboard: "/dashboard",
  privacy: "/privacy",
} as const;

export type ConsentState = "valid" | "missing" | "unknown";
export type AccessState = { signedIn: false } | { signedIn: true; consent: ConsentState };

/** Anyone can open these. */
const PUBLIC_PATHS: readonly string[] = [ROUTES.privacy];
/** Only for signed-out users. */
const SIGNED_OUT_PATHS: readonly string[] = [ROUTES.login];
/** Route handlers that check auth themselves (magic link callback, API for web and iOS). */
const SELF_GUARDED_PREFIXES: readonly string[] = ["/auth/", "/api/"];

function matches(pathname: string, paths: readonly string[]): boolean {
  return paths.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

/** Returns the path to redirect to, or null when the user may stay on `pathname`. */
export function resolveRedirect(pathname: string, state: AccessState): string | null {
  if (SELF_GUARDED_PREFIXES.some((prefix) => pathname.startsWith(prefix))) return null;
  if (matches(pathname, PUBLIC_PATHS)) return null;

  if (!state.signedIn) {
    return matches(pathname, SIGNED_OUT_PATHS) ? null : ROUTES.login;
  }

  if (pathname === ROUTES.home || matches(pathname, SIGNED_OUT_PATHS)) {
    return state.consent === "missing" ? ROUTES.consent : ROUTES.dashboard;
  }

  if (matches(pathname, [ROUTES.consent])) {
    return state.consent === "valid" ? ROUTES.dashboard : null;
  }

  // Every other page shows app content and needs consent.
  return state.consent === "missing" ? ROUTES.consent : null;
}

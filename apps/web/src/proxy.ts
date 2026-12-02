import { NextResponse, type NextRequest } from "next/server";
import { resolveRedirect } from "@/lib/access";
import { updateSession } from "@/lib/supabase/proxy";

export async function proxy(request: NextRequest) {
  const { response, userId } = await updateSession(request);

  // The proxy only knows if the user is signed in. Pages check consent with the database.
  const target = resolveRedirect(
    request.nextUrl.pathname,
    userId ? { signedIn: true, consent: "unknown" } : { signedIn: false },
  );
  if (!target) return response;

  const url = request.nextUrl.clone();
  url.pathname = target;
  url.search = "";
  const redirect = NextResponse.redirect(url);
  // Keep refreshed session cookies on the redirect.
  for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
  return redirect;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};

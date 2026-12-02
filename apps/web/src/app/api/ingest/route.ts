import type { Json } from "@gym-track/db";
import { NextResponse } from "next/server";
import { handleIngest, INGEST_MAX_BODY_BYTES } from "@/lib/ingest";
import { getRequestOrigin } from "@/lib/request-origin";
import { getSessionProfile } from "@/lib/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

/**
 * Saves health data (workouts, daily metrics, run series) for the signed-in user.
 * The body is the shared IngestRequest from @gym-track/contracts. All rules live in lib/ingest.ts.
 * Auth is the cookie session and same-origin only. Bearer auth for the iOS app comes in #20.
 */
export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  const session = await getSessionProfile(supabase);

  // Don't read a body that already says it is too big.
  const contentLength = request.headers.get("content-length");
  const tooBig = Number(contentLength) > INGEST_MAX_BODY_BYTES;
  const bodyText = session && !tooBig ? await request.text() : "";

  const { status, body } = await handleIngest({
    session,
    bodyText,
    contentLength,
    requestOrigin: request.headers.get("origin"),
    appOrigin: await getRequestOrigin(),
    callRpc: async (payload) => {
      const { data, error } = await supabase.rpc("ingest_batch", { payload: payload as unknown as Json });
      return { data, error };
    },
    logError: (message, meta) => console.error(message, meta),
  });

  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

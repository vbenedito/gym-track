import {
  hasValidConsent,
  ingestRequestSchema,
  ingestResponseSchema,
  type IngestRequest,
  type IngestResponse,
} from "@gym-track/contracts";
import type { SessionProfile } from "@/lib/session";

/**
 * Logic of POST /api/ingest, without Next.js or Supabase imports, so it is easy to unit test.
 * The route file wires in the real session and the database call.
 *
 * Health data rule: nothing from the request body is ever logged or returned in an error.
 */

/** Max request body: 2 MB. 500 items with a 720-point series each is well below this. */
export const INGEST_MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_ISSUES = 20;

export type IngestIssue = { path: string; message: string };

export type IngestResult =
  | { status: 200; body: IngestResponse }
  | { status: 401 | 403 | 413 | 500; body: { error: string } }
  | { status: 400; body: { error: string; issues?: IngestIssue[] } };

export type RpcResult = { data: unknown; error: { code?: string; message: string } | null };

export type IngestInput = {
  /** The signed-in user and profile, or null when signed out. */
  session: SessionProfile | null;
  /** Raw request body. Pass "" when the body was not read because content-length was too big. */
  bodyText: string;
  /** Value of the content-length header, if any. */
  contentLength?: string | null;
  /** Value of the Origin header, if any. */
  requestOrigin?: string | null;
  /** Origin of this app, e.g. https://gym-track.example. */
  appOrigin: string;
  /** Calls public.ingest_batch() as the signed-in user. */
  callRpc: (request: IngestRequest) => Promise<RpcResult>;
  /** Server-side log. Never receives request contents. */
  logError?: (message: string, meta?: Record<string, unknown>) => void;
};

const error = <S extends 401 | 403 | 413 | 500>(status: S, message: string) =>
  ({ status, body: { error: message } }) as const;

export async function handleIngest(input: IngestInput): Promise<IngestResult> {
  const { session, bodyText, callRpc } = input;
  const logError = input.logError ?? (() => {});

  // Same-origin only for now: the cookie session must not be usable from other sites (CSRF).
  // Bearer auth for the iOS app (no Origin header, token instead of cookies) comes in #20.
  if (input.requestOrigin != null && input.requestOrigin !== input.appOrigin) {
    return error(403, "Cross-origin requests are not allowed");
  }

  if (!session) return error(401, "Not signed in");
  if (!hasValidConsent(session.profile)) return error(403, "Health data consent is required");

  const declaredLength = Number(input.contentLength);
  if (
    (input.contentLength != null && Number.isFinite(declaredLength) && declaredLength > INGEST_MAX_BODY_BYTES) ||
    bodyText.length > INGEST_MAX_BODY_BYTES ||
    Buffer.byteLength(bodyText, "utf8") > INGEST_MAX_BODY_BYTES
  ) {
    return error(413, "Request body is too large (max 2 MB)");
  }

  let json: unknown;
  try {
    json = JSON.parse(bodyText);
  } catch {
    return { status: 400, body: { error: "Invalid JSON" } };
  }

  const parsed = ingestRequestSchema.safeParse(json);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, MAX_ISSUES)
      .map((issue) => ({ path: issue.path.join("."), message: issue.message }));
    return { status: 400, body: { error: "Invalid request", issues } };
  }

  let result: RpcResult;
  try {
    result = await callRpc(parsed.data);
  } catch (e) {
    logError("ingest rpc threw", { name: e instanceof Error ? e.name : "unknown" });
    return error(500, "Could not save the data");
  }

  if (result.error) {
    // 42501: row-level security said no (for example consent was withdrawn a moment ago).
    if (result.error.code === "42501") return error(403, "Health data consent is required");
    // Log only the error code, never the message or the payload.
    logError("ingest rpc failed", { code: result.error.code });
    return error(500, "Could not save the data");
  }

  const response = ingestResponseSchema.safeParse(result.data);
  if (!response.success) {
    logError("ingest rpc returned an unexpected shape");
    return error(500, "Could not save the data");
  }
  return { status: 200, body: response.data };
}

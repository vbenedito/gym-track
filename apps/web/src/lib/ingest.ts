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

export type BodyReadResult = { ok: true; text: string } | { ok: false };

/**
 * Reads a request body as UTF-8 text, but stops as soon as more than maxBytes have arrived.
 * Works without a content-length header (chunked requests): the limit is on bytes really read.
 */
export async function readBodyWithLimit(
  stream: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<BodyReadResult> {
  if (!stream) return { ok: true, text: "" };
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false };
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } finally {
    reader.releaseLock();
  }
  return { ok: true, text };
}

export type AccessInput = {
  /** The signed-in user and profile, or null when signed out. */
  session: SessionProfile | null;
  /** Value of the content-length header, if any. */
  contentLength?: string | null;
  /** Value of the Origin header, if any. */
  requestOrigin?: string | null;
  /** Value of the Sec-Fetch-Site header, if any. Only used when there is no Origin header. */
  secFetchSite?: string | null;
  /** Origin of this app, e.g. https://gym-track.example. */
  appOrigin: string;
};

export type IngestInput = AccessInput & {
  /** Reads the body (with a size limit). Only called after the access checks pass. */
  readBody: () => Promise<BodyReadResult>;
  /** Calls public.ingest_batch() as the signed-in user. */
  callRpc: (request: IngestRequest) => Promise<RpcResult>;
  /** Server-side log. Never receives request contents. */
  logError?: (message: string, meta?: Record<string, unknown>) => void;
};

type IngestError = Extract<IngestResult, { status: 401 | 403 | 413 | 500 }>;

const error = <S extends 401 | 403 | 413 | 500>(status: S, message: string) =>
  ({ status, body: { error: message } }) as const;

const TOO_LARGE = "Request body is too large (max 2 MB)";

/**
 * Origin, auth, consent and declared size, in this order. Runs BEFORE the body is read.
 * Returns the error to send, or null when the request may continue.
 */
export function checkAccess(input: AccessInput): IngestError | null {
  // Same-origin only for now: the cookie session must not be usable from other sites (CSRF).
  // Bearer auth for the iOS app (no Origin header, token instead of cookies) comes in #20.
  if (input.requestOrigin != null) {
    if (input.requestOrigin !== input.appOrigin) return error(403, "Cross-origin requests are not allowed");
  } else if (input.secFetchSite != null && input.secFetchSite !== "same-origin" && input.secFetchSite !== "none") {
    // No Origin header: a browser still says where the request came from with Sec-Fetch-Site.
    return error(403, "Cross-origin requests are not allowed");
  }

  if (!input.session) return error(401, "Not signed in");
  if (!hasValidConsent(input.session.profile)) return error(403, "Health data consent is required");

  const declaredLength = Number(input.contentLength);
  if (input.contentLength != null && Number.isFinite(declaredLength) && declaredLength > INGEST_MAX_BODY_BYTES) {
    return error(413, TOO_LARGE);
  }
  return null;
}

export async function handleIngest(input: IngestInput): Promise<IngestResult> {
  const { callRpc } = input;
  const logError = input.logError ?? (() => {});

  const denied = checkAccess(input);
  if (denied) return denied;

  const read = await input.readBody();
  if (!read.ok || read.text.length > INGEST_MAX_BODY_BYTES || Buffer.byteLength(read.text, "utf8") > INGEST_MAX_BODY_BYTES) {
    return error(413, TOO_LARGE);
  }
  const bodyText = read.text;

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

import { CONSENT_VERSION, type IngestRequestInput } from "@gym-track/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  checkAccess,
  handleIngest,
  INGEST_MAX_BODY_BYTES,
  readBodyWithLimit,
  type IngestInput,
  type RpcResult,
} from "@/lib/ingest";

const APP_ORIGIN = "https://gym-track.example";

const consentedSession: NonNullable<IngestInput["session"]> = {
  userId: "6f1c2a8e-3b5d-4c7e-9f10-2a3b4c5d6e7f",
  email: null,
  profile: {
    userId: "6f1c2a8e-3b5d-4c7e-9f10-2a3b4c5d6e7f",
    locale: "en",
    timezone: "UTC",
    consentAt: "2026-12-01T10:00:00Z",
    consentVersion: CONSENT_VERSION,
    createdAt: "2026-12-01T09:00:00Z",
  },
};

const noConsentSession = {
  ...consentedSession,
  profile: { ...consentedSession.profile!, consentAt: null, consentVersion: null },
};
const oldConsentSession = {
  ...consentedSession,
  profile: { ...consentedSession.profile!, consentVersion: "2020-01-01" },
};

const validRequest: IngestRequestInput = {
  dailyMetrics: [{ date: "2026-11-01", hrvMs: 55, restingHr: 52, sleepMin: 420, vo2max: null }],
};

const okCounts = { inserted: 1, updated: 0, skipped: 0 };
const zero = { inserted: 0, updated: 0, skipped: 0 };
const okRpc: RpcResult = { data: { workouts: zero, dailyMetrics: okCounts, series: zero }, error: null };

/** A request body stream that delivers the text in small chunks, like a chunked upload. */
function streamOf(text: string, chunkBytes = 64 * 1024): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) return controller.close();
      controller.enqueue(bytes.slice(offset, offset + chunkBytes));
      offset += chunkBytes;
    },
  });
}

type SetupOptions = Partial<IngestInput> & { bodyText?: string };

function setup({ bodyText = JSON.stringify(validRequest), ...overrides }: SetupOptions = {}, rpcResult: RpcResult = okRpc) {
  const callRpc = vi.fn<IngestInput["callRpc"]>(async () => rpcResult);
  const logError = vi.fn();
  const readBody = vi.fn<IngestInput["readBody"]>(() => readBodyWithLimit(streamOf(bodyText), INGEST_MAX_BODY_BYTES));
  const input: IngestInput = {
    session: consentedSession,
    appOrigin: APP_ORIGIN,
    readBody,
    callRpc,
    logError,
    ...overrides,
  };
  return { run: () => handleIngest(input), callRpc, logError, readBody };
}

describe("readBodyWithLimit", () => {
  it("reads a small body", async () => {
    expect(await readBodyWithLimit(streamOf("héllo"), 100)).toEqual({ ok: true, text: "héllo" });
  });

  it("treats a missing body as empty text", async () => {
    expect(await readBodyWithLimit(null, 100)).toEqual({ ok: true, text: "" });
  });

  it("accepts a body of exactly the limit and rejects one byte more", async () => {
    expect((await readBodyWithLimit(streamOf("a".repeat(100)), 100)).ok).toBe(true);
    expect((await readBodyWithLimit(streamOf("a".repeat(101)), 100)).ok).toBe(false);
  });

  it("counts bytes, and decodes characters split across chunks", async () => {
    expect(await readBodyWithLimit(streamOf("€€€", 2), 9)).toEqual({ ok: true, text: "€€€" });
    expect((await readBodyWithLimit(streamOf("€€€€", 2), 9)).ok).toBe(false);
  });

  it("stops reading and cancels the stream as soon as the limit is passed", async () => {
    let pulls = 0;
    let cancelled = false;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls++;
        controller.enqueue(new Uint8Array(10));
      },
      cancel() {
        cancelled = true;
      },
    });
    expect((await readBodyWithLimit(endless, 100)).ok).toBe(false);
    expect(cancelled).toBe(true);
    // 11 chunks of 10 bytes pass the limit. The stream may be pulled a little ahead, but never endlessly.
    expect(pulls).toBeLessThan(20);
  });
});

describe("checkAccess", () => {
  const base = { session: consentedSession, appOrigin: APP_ORIGIN };

  it("allows a consented user without Origin and Sec-Fetch-Site headers", () => {
    expect(checkAccess(base)).toBeNull();
  });

  it.each(["same-origin", "none"])("allows a missing Origin with Sec-Fetch-Site: %s", (secFetchSite) => {
    expect(checkAccess({ ...base, secFetchSite })).toBeNull();
  });

  it.each(["cross-site", "same-site", ""])("rejects a missing Origin with Sec-Fetch-Site: '%s'", (secFetchSite) => {
    expect(checkAccess({ ...base, secFetchSite })?.status).toBe(403);
  });

  it("uses Origin when it is present, whatever Sec-Fetch-Site says", () => {
    expect(checkAccess({ ...base, requestOrigin: APP_ORIGIN, secFetchSite: "cross-site" })).toBeNull();
    expect(checkAccess({ ...base, requestOrigin: "https://evil.example", secFetchSite: "same-origin" })?.status).toBe(403);
  });
});

describe("handleIngest", () => {
  it("200: saves a valid request and returns the counts", async () => {
    const { run, callRpc } = setup();
    const result = await run();
    expect(result).toEqual({ status: 200, body: { workouts: zero, dailyMetrics: okCounts, series: zero } });
    expect(callRpc).toHaveBeenCalledTimes(1);
    // The parsed request (with defaults) goes to the database.
    expect(callRpc.mock.calls[0]![0]).toMatchObject({ workouts: [], series: [], dailyMetrics: validRequest.dailyMetrics });
  });

  it("200: accepts a request from the same origin", async () => {
    const { run } = setup({ requestOrigin: APP_ORIGIN });
    expect((await run()).status).toBe(200);
  });

  describe("401", () => {
    it("rejects a signed-out user without touching the database", async () => {
      const { run, callRpc, readBody } = setup({ session: null });
      expect(await run()).toEqual({ status: 401, body: { error: "Not signed in" } });
      expect(callRpc).not.toHaveBeenCalled();
      expect(readBody).not.toHaveBeenCalled();
    });
  });

  describe("403", () => {
    it("rejects a user who never gave consent", async () => {
      const { run, callRpc, readBody } = setup({ session: noConsentSession });
      expect((await run()).status).toBe(403);
      expect(callRpc).not.toHaveBeenCalled();
      expect(readBody).not.toHaveBeenCalled();
    });

    it("rejects a user with an old consent version", async () => {
      const { run, readBody } = setup({ session: oldConsentSession });
      expect((await run()).status).toBe(403);
      expect(readBody).not.toHaveBeenCalled();
    });

    it("rejects a user without a profile row", async () => {
      const { run } = setup({ session: { ...consentedSession, profile: null } });
      expect((await run()).status).toBe(403);
    });

    it.each(["https://evil.example", "null", "http://gym-track.example"])("rejects the origin %s", async (origin) => {
      const { run, callRpc, readBody } = setup({ requestOrigin: origin });
      expect((await run()).status).toBe(403);
      expect(callRpc).not.toHaveBeenCalled();
      expect(readBody).not.toHaveBeenCalled();
    });

    it("rejects a request without Origin when Sec-Fetch-Site says cross-site", async () => {
      const { run, readBody } = setup({ secFetchSite: "cross-site" });
      expect((await run()).status).toBe(403);
      expect(readBody).not.toHaveBeenCalled();
    });

    it("accepts a request without Origin when Sec-Fetch-Site is same-origin", async () => {
      expect((await setup({ secFetchSite: "same-origin" }).run()).status).toBe(200);
    });

    it("checks the origin before the session, so other sites learn nothing", async () => {
      const { run } = setup({ session: null, requestOrigin: "https://evil.example" });
      expect((await run()).status).toBe(403);
    });

    it("maps a database permission error (consent withdrawn a moment ago) to 403", async () => {
      const { run, logError } = setup({}, { data: null, error: { code: "42501", message: "rls" } });
      expect((await run()).status).toBe(403);
      expect(logError).not.toHaveBeenCalled();
    });
  });

  describe("413", () => {
    it("rejects a content-length over 2 MB without reading the body", async () => {
      const { run, callRpc, readBody } = setup({ contentLength: String(INGEST_MAX_BODY_BYTES + 1) });
      expect((await run()).status).toBe(413);
      expect(callRpc).not.toHaveBeenCalled();
      expect(readBody).not.toHaveBeenCalled();
    });

    it("rejects a body that grows past 2 MB without any content-length (chunked)", async () => {
      const { run, callRpc } = setup({ bodyText: " ".repeat(INGEST_MAX_BODY_BYTES + 1), contentLength: null });
      expect((await run()).status).toBe(413);
      expect(callRpc).not.toHaveBeenCalled();
    });

    it("returns 413 when the body reader reports the limit was passed", async () => {
      const { run } = setup({ readBody: async () => ({ ok: false }) });
      expect(await run()).toEqual({ status: 413, body: { error: "Request body is too large (max 2 MB)" } });
    });

    it("rejects a body over 2 MB when content-length is missing or wrong", async () => {
      const big = " ".repeat(INGEST_MAX_BODY_BYTES + 1);
      expect((await setup({ bodyText: big }).run()).status).toBe(413);
      expect((await setup({ bodyText: big, contentLength: "10" }).run()).status).toBe(413);
    });

    it("counts bytes, not characters", async () => {
      // 3 bytes per character, so this is under 2 MB in characters but over in bytes.
      const bodyText = "€".repeat(Math.ceil(INGEST_MAX_BODY_BYTES / 3) + 1);
      expect(bodyText.length).toBeLessThan(INGEST_MAX_BODY_BYTES);
      expect((await setup({ bodyText }).run()).status).toBe(413);
    });
  });

  describe("400", () => {
    it("rejects invalid JSON", async () => {
      const { run, callRpc } = setup({ bodyText: "{not json" });
      expect(await run()).toEqual({ status: 400, body: { error: "Invalid JSON" } });
      expect(callRpc).not.toHaveBeenCalled();
    });

    it("rejects an empty body as invalid JSON", async () => {
      expect((await setup({ bodyText: "" }).run()).status).toBe(400);
    });

    it("rejects a request that breaks the schema, with a compact issue list", async () => {
      const bodyText = JSON.stringify({
        dailyMetrics: [{ date: "2026-11-01", hrvMs: 9999, restingHr: null, sleepMin: null, vo2max: null }],
      });
      const { run, callRpc } = setup({ bodyText });
      const result = await run();
      expect(result.status).toBe(400);
      if (result.status !== 400) throw new Error("unreachable");
      expect(result.body.error).toBe("Invalid request");
      expect(result.body.issues).toEqual([expect.objectContaining({ path: "dailyMetrics.0.hrvMs" })]);
      // The issues don't echo the submitted values.
      expect(JSON.stringify(result.body)).not.toContain("9999");
      expect(callRpc).not.toHaveBeenCalled();
    });

    it("rejects an empty request", async () => {
      expect((await setup({ bodyText: "{}" }).run()).status).toBe(400);
    });

    it("rejects a body that is not an object", async () => {
      expect((await setup({ bodyText: "[1]" }).run()).status).toBe(400);
    });

    it("limits the number of issues", async () => {
      const workouts = Array.from({ length: 100 }, () => ({}));
      const result = await setup({ bodyText: JSON.stringify({ workouts }) }).run();
      if (result.status !== 400) throw new Error("expected 400");
      expect(result.body.issues!.length).toBeLessThanOrEqual(20);
    });
  });

  describe("500", () => {
    it("returns a generic message and logs only the error code", async () => {
      const { run, logError } = setup({}, { data: null, error: { code: "23514", message: "secret details 55.5" } });
      const result = await run();
      expect(result).toEqual({ status: 500, body: { error: "Could not save the data" } });
      expect(logError).toHaveBeenCalledWith("ingest rpc failed", { code: "23514" });
      expect(JSON.stringify(logError.mock.calls)).not.toContain("secret");
    });

    it("handles a database call that throws", async () => {
      const callRpc = vi.fn(async () => {
        throw new Error("connection lost, payload 55.5");
      });
      const logError = vi.fn();
      const result = await handleIngest({
        session: consentedSession,
        readBody: async () => ({ ok: true, text: JSON.stringify(validRequest) }),
        appOrigin: APP_ORIGIN,
        callRpc,
        logError,
      });
      expect(result).toEqual({ status: 500, body: { error: "Could not save the data" } });
      expect(JSON.stringify(logError.mock.calls)).not.toContain("55.5");
    });

    it("rejects a database answer that does not match the contract", async () => {
      const { run } = setup({}, { data: { workouts: zero }, error: null });
      expect((await run()).status).toBe(500);
    });
  });
});

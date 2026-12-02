import { describe, expect, it, vi } from "vitest";
import { backoffDelayMs, classifyStatus, parseRetryAfter } from "@/lib/import/retry";
import { createProgressThrottle, percentRead } from "@/lib/import/progress";
import { ImportError, sendBatch } from "@/lib/import/send-batch";
import { addResponse, emptyTotals } from "@/lib/import/totals";

const counts = (inserted: number, updated = 0, skipped = 0) => ({ inserted, updated, skipped });
const okBody = { workouts: counts(2, 1), dailyMetrics: counts(3), series: counts(0, 0, 1) };
const batch = { workouts: [], dailyMetrics: [{ date: "2026-01-01", hrvMs: 40, restingHr: null, sleepMin: null, vo2max: null }], series: [] };

const json = (status: number, body: unknown = {}, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

describe("classifyStatus", () => {
  it.each([
    [200, { kind: "ok" }],
    [429, { kind: "retry", code: "rateLimited" }],
    [500, { kind: "retry", code: "server" }],
    [503, { kind: "retry", code: "server" }],
    [401, { kind: "fatal", code: "unauthorized" }],
    [403, { kind: "fatal", code: "consentRequired" }],
    [413, { kind: "fatal", code: "tooLarge" }],
    [400, { kind: "fatal", code: "invalidData" }],
    [404, { kind: "fatal", code: "unknown" }],
  ])("%s", (status, expected) => {
    expect(classifyStatus(status)).toEqual(expected);
  });
});

describe("backoff", () => {
  it("doubles each time and is capped", () => {
    expect([0, 1, 2].map((n) => backoffDelayMs(n))).toEqual([1000, 2000, 4000]);
    expect(backoffDelayMs(10)).toBe(30_000);
  });

  it("respects a longer Retry-After, but not beyond the cap", () => {
    expect(backoffDelayMs(0, 5000)).toBe(5000);
    expect(backoffDelayMs(2, 1000)).toBe(4000);
    expect(backoffDelayMs(0, 600_000)).toBe(30_000);
  });

  it("parses Retry-After as seconds or as a date", () => {
    expect(parseRetryAfter("7", 0)).toBe(7000);
    expect(parseRetryAfter("Thu, 01 Jan 2026 00:00:10 GMT", Date.parse("2026-01-01T00:00:00Z"))).toBe(10_000);
    expect(parseRetryAfter("Thu, 01 Jan 2026 00:00:00 GMT", Date.parse("2026-01-01T00:00:05Z"))).toBe(0);
    expect(parseRetryAfter("soon", 0)).toBeNull();
    expect(parseRetryAfter(null, 0)).toBeNull();
  });
});

describe("totals", () => {
  it("sums counts per kind without changing the inputs", () => {
    const start = emptyTotals();
    const once = addResponse(start, okBody);
    const twice = addResponse(once, okBody);
    expect(start).toEqual(emptyTotals());
    expect(twice.workouts).toEqual(counts(4, 2));
    expect(twice.dailyMetrics).toEqual(counts(6));
    expect(twice.series).toEqual(counts(0, 0, 2));
  });
});

describe("progress", () => {
  it("computes a clamped whole percent", () => {
    expect(percentRead(50, 200)).toBe(25);
    expect(percentRead(500, 200)).toBe(100);
    expect(percentRead(5, 0)).toBe(0);
  });

  it("throttles by time and by unchanged percent", () => {
    const shouldPost = createProgressThrottle(100);
    expect(shouldPost(1, 0)).toBe(true);
    expect(shouldPost(2, 50)).toBe(false);
    expect(shouldPost(1, 200)).toBe(false);
    expect(shouldPost(2, 200)).toBe(true);
  });
});

describe("sendBatch", () => {
  const sleep = vi.fn(async (_ms: number, _signal?: AbortSignal) => {});

  it("sends JSON with same-origin credentials and returns the counts", async () => {
    const fetchMock = vi.fn(async () => json(200, okBody));
    await expect(sendBatch(batch, { fetch: fetchMock, sleep })).resolves.toEqual(okBody);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/ingest");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("same-origin");
    expect(JSON.parse(init.body as string)).toEqual(batch);
  });

  it("retries 5xx and network errors with backoff, then succeeds", async () => {
    sleep.mockClear();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(503))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(json(200, okBody));
    await expect(sendBatch(batch, { fetch: fetchMock, sleep })).resolves.toEqual(okBody);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([1000, 2000]);
  });

  it("waits for Retry-After on 429", async () => {
    sleep.mockClear();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(429, {}, { "retry-after": "8" }))
      .mockResolvedValueOnce(json(200, okBody));
    await sendBatch(batch, { fetch: fetchMock, sleep });
    expect(sleep.mock.calls[0]?.[0]).toBe(8000);
  });

  it("gives up after 3 retries with the matching code", async () => {
    const fetchMock = vi.fn(async () => json(500));
    await expect(sendBatch(batch, { fetch: fetchMock, sleep })).rejects.toMatchObject({ code: "server" });
    expect(fetchMock).toHaveBeenCalledTimes(4);

    const down = vi.fn().mockRejectedValue(new TypeError("offline"));
    await expect(sendBatch(batch, { fetch: down, sleep })).rejects.toMatchObject({ code: "network" });

    const limited = vi.fn(async () => json(429));
    await expect(sendBatch(batch, { fetch: limited, sleep })).rejects.toMatchObject({ code: "rateLimited" });
  });

  it.each([
    [401, "unauthorized"],
    [403, "consentRequired"],
    [413, "tooLarge"],
    [400, "invalidData"],
  ])("%s is fatal and not retried", async (status, code) => {
    const fetchMock = vi.fn(async () => json(status, { error: "x" }));
    const error = await sendBatch(batch, { fetch: fetchMock, sleep }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ImportError);
    expect(error).toMatchObject({ code });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("treats a 200 with an unexpected body as a server error", async () => {
    const fetchMock = vi.fn(async () => json(200, { nope: true }));
    await expect(sendBatch(batch, { fetch: fetchMock, sleep })).rejects.toMatchObject({ code: "server" });
  });

  it("throws the abort reason when cancelled", async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn(async () => {
      controller.abort();
      throw new DOMException("aborted", "AbortError");
    });
    const error = await sendBatch(batch, { fetch: fetchMock, sleep, signal: controller.signal }).catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(ImportError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import type { WorkerOutMessage } from "@/lib/import/messages";
import { runImport } from "@/lib/import/run-import";

const fixture = readFileSync(
  fileURLToPath(new URL("../../../packages/healthkit-mapper/test/fixtures/export.synthetic.xml", import.meta.url)),
  "utf8",
);

const counts = (inserted: number) => ({ inserted, updated: 0, skipped: 0 });
const ok = () =>
  new Response(JSON.stringify({ workouts: counts(4), dailyMetrics: counts(3), series: counts(2) }), { status: 200 });

async function run(fetchImpl: typeof fetch, file: Blob = new Blob([fixture]), signal = new AbortController().signal) {
  const messages: WorkerOutMessage[] = [];
  await runImport({ file, post: (m) => messages.push(m), signal, fetch: fetchImpl, sleep: async () => {} });
  return messages;
}

describe("runImport", () => {
  it("parses the synthetic export, uploads the batches and reports totals", async () => {
    const fetchMock = vi.fn(async () => ok());
    const messages = await run(fetchMock);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const sent = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(sent.workouts).toHaveLength(4);
    expect(sent.dailyMetrics).toHaveLength(3);
    expect(sent.series).toHaveLength(2);

    expect(messages.some((m) => m.type === "progress" && m.phase === "reading" && m.pass === 1)).toBe(true);
    expect(messages.some((m) => m.type === "progress" && m.phase === "reading" && m.pass === 2)).toBe(true);
    expect(messages).toContainEqual({ type: "progress", phase: "uploading", batch: 1, batches: 1 });
    const last = messages.at(-1);
    expect(last).toMatchObject({ type: "done", totals: { workouts: counts(4) } });
    expect(messages.filter((m) => ["done", "error", "cancelled"].includes(m.type))).toHaveLength(1);
  });

  it("always posts 100% at the end of each reading pass, even when the throttle drops it", async () => {
    const messages = await run(vi.fn(async () => ok()));
    for (const pass of [1, 2]) {
      const percents = messages.flatMap((m) => (m.type === "progress" && m.phase === "reading" && m.pass === pass ? [m.percent] : []));
      expect(percents.at(-1)).toBe(100);
    }
    // Pass 2 starts only after the 100% of pass 1.
    const firstPass2 = messages.findIndex((m) => m.type === "progress" && m.phase === "reading" && m.pass === 2);
    expect(messages[firstPass2 - 1]).toEqual({ type: "progress", phase: "reading", pass: 1, percent: 100 });
  });

  it("posts only counts and codes, never XML text", async () => {
    const messages = await run(vi.fn(async () => ok()));
    expect(JSON.stringify(messages)).not.toContain("HKWorkoutActivityType");
    expect(JSON.stringify(messages)).not.toContain("<");
  });

  it("reports parseFailed for a file that is not an Apple Health export", async () => {
    const fetchMock = vi.fn();
    const messages = await run(fetchMock, new Blob(["<html><body>hi</body></html>"]));
    expect(messages.at(-1)).toEqual({ type: "error", code: "parseFailed" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a fatal upload error with its code", async () => {
    const messages = await run(vi.fn(async () => new Response("{}", { status: 401 })));
    expect(messages.at(-1)).toEqual({ type: "error", code: "unauthorized" });
  });

  it("posts cancelled when aborted before and during the upload", async () => {
    const early = new AbortController();
    early.abort();
    expect((await run(vi.fn(), undefined, early.signal)).at(-1)).toEqual({ type: "cancelled" });

    const controller = new AbortController();
    const fetchMock = vi.fn(async () => {
      controller.abort();
      throw new DOMException("aborted", "AbortError");
    });
    expect((await run(fetchMock, undefined, controller.signal)).at(-1)).toEqual({ type: "cancelled" });
  });
});

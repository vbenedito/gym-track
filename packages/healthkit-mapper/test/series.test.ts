import { describe, expect, it } from "vitest";
import { ingestRunSeriesSchema, RUN_SERIES_MAX_POINTS } from "@gym-track/contracts";
import { RunSeriesBuilder, type RunWindow } from "../src";

const START = Date.UTC(2026, 10, 30, 9, 0, 0); // 06:00 at -03:00
const sec = (s: number) => START + s * 1000;
const window = (sourceId: string, from: number, to: number): RunWindow => ({ sourceId, startMs: sec(from), endMs: sec(to) });

describe("RunSeriesBuilder", () => {
  it("treats the run as [start, end): a heart rate sample exactly at the end adds no extra point", () => {
    const builder = new RunSeriesBuilder([window("xml:a", 0, 60)]);
    builder.addHeartRate(sec(59), 150);
    builder.addHeartRate(sec(60), 190);
    expect(builder.result()[0]?.points).toEqual([[30, 150, null]]);
  });

  it("buckets heart rate every 30 s and rounds the mean", () => {
    const builder = new RunSeriesBuilder([window("xml:a", 0, 300)]);
    builder.addHeartRate(sec(1), 140);
    builder.addHeartRate(sec(29), 143); // same bucket: mean 141.5 -> 142
    builder.addHeartRate(sec(30), 150);
    builder.addHeartRate(sec(95), 160);
    const [series] = builder.result();
    expect(series?.points).toEqual([
      [0, 142, null],
      [30, 150, null],
      [90, 160, null],
    ]);
    expect(ingestRunSeriesSchema.safeParse(series).success).toBe(true);
  });

  it("computes pace in seconds per km", () => {
    const builder = new RunSeriesBuilder([window("xml:a", 0, 300)]);
    builder.addDistance(sec(0), sec(30), 100); // 30 s per 100 m = 300 s/km
    builder.addDistance(sec(30), sec(60), 125); // 240 s/km
    const [series] = builder.result();
    expect(series?.points).toEqual([
      [0, null, 300],
      [30, null, 240],
    ]);
  });

  it("spreads one distance sample over the buckets it touches", () => {
    const builder = new RunSeriesBuilder([window("xml:a", 0, 300)]);
    builder.addDistance(sec(0), sec(120), 400); // 4 buckets, 100 m each, 300 s/km
    expect(builder.result()[0]?.points).toEqual([
      [0, null, 300],
      [30, null, 300],
      [60, null, 300],
      [90, null, 300],
    ]);
  });

  it("splits a sample that does not line up with the buckets by overlap", () => {
    const builder = new RunSeriesBuilder([window("xml:a", 0, 300)]);
    builder.addDistance(sec(15), sec(45), 100); // 15 s in bucket 0 and 15 s in bucket 1, 50 m each
    expect(builder.result()[0]?.points).toEqual([
      [0, null, 300],
      [30, null, 300],
    ]);
  });

  it("only counts the part of a distance sample that is inside the run", () => {
    const builder = new RunSeriesBuilder([window("xml:a", 30, 90)]);
    builder.addDistance(sec(0), sec(60), 200); // half of it (100 m) is inside: bucket 0 of the run
    expect(builder.result()[0]?.points).toEqual([[0, null, 300]]);
  });

  it("sets pace to null outside 60-3600 s/km and drops empty buckets", () => {
    const builder = new RunSeriesBuilder([window("xml:a", 0, 300)]);
    builder.addDistance(sec(0), sec(30), 1000); // 30 s/km: too fast
    builder.addDistance(sec(30), sec(60), 1); // 30000 s/km: too slow
    builder.addHeartRate(sec(35), 150);
    builder.addDistance(sec(60), sec(90), 0); // no distance, no heart rate: dropped
    expect(builder.result()[0]?.points).toEqual([[30, 150, null]]);
  });

  it("ignores heart rate values outside 20-250 bpm", () => {
    const builder = new RunSeriesBuilder([window("xml:a", 0, 300)]);
    builder.addHeartRate(sec(5), 5);
    builder.addHeartRate(sec(5), 400);
    expect(builder.result()).toEqual([]);
  });

  it("ignores samples outside every run and gives no series for empty runs", () => {
    const builder = new RunSeriesBuilder([window("xml:a", 100, 200)]);
    builder.addHeartRate(sec(99), 150);
    builder.addHeartRate(sec(201), 150);
    builder.addDistance(sec(0), sec(100), 500);
    expect(builder.result()).toEqual([]);
  });

  it("caps the series at RUN_SERIES_MAX_POINTS", () => {
    const hours = 8;
    const builder = new RunSeriesBuilder([window("xml:long", 0, hours * 3600)]);
    for (let s = 0; s < hours * 3600; s += 10) builder.addHeartRate(sec(s), 140);
    const [series] = builder.result();
    expect(series?.points).toHaveLength(RUN_SERIES_MAX_POINTS);
    expect(series?.points.at(-1)?.[0]).toBe((RUN_SERIES_MAX_POINTS - 1) * 30);
    expect(ingestRunSeriesSchema.safeParse(series).success).toBe(true);
  });

  it("finds the right run among many windows (binary search)", () => {
    const windows = Array.from({ length: 5000 }, (_, i) => window(`xml:${i}`, i * 1000, i * 1000 + 600));
    const builder = new RunSeriesBuilder([...windows].reverse()); // unsorted input
    builder.addHeartRate(sec(1234 * 1000 + 45), 150);
    builder.addHeartRate(sec(1234 * 1000 + 700), 99); // gap between runs
    builder.addHeartRate(sec(4999 * 1000 + 599), 160); // last second of the last run
    const series = builder.result();
    expect(series.map((s) => s.workoutSourceId)).toEqual(["xml:1234", "xml:4999"]);
    expect(series[0]?.points).toEqual([[30, 150, null]]);
  });

  it("handles overlapping runs", () => {
    const builder = new RunSeriesBuilder([window("xml:long", 0, 1000), window("xml:short", 100, 200)]);
    builder.addHeartRate(sec(500), 150); // only in the long run
    builder.addHeartRate(sec(150), 160); // in both
    const byId = Object.fromEntries(builder.result().map((s) => [s.workoutSourceId, s.points]));
    expect(byId["xml:long"]).toEqual([
      [150, 160, null],
      [480, 150, null],
    ]);
    expect(byId["xml:short"]).toEqual([[30, 160, null]]);
  });

  describe("add (XML records)", () => {
    const hr = (startDate: string, value: string, unit = "count/min") => ({
      type: "HKQuantityTypeIdentifierHeartRate",
      startDate,
      endDate: startDate,
      value,
      unit,
    });
    const distance = (startDate: string, endDate: string, value: string, unit: string) => ({
      type: "HKQuantityTypeIdentifierDistanceWalkingRunning",
      startDate,
      endDate,
      value,
      unit,
    });
    const run = { sourceId: "xml:a", startMs: Date.parse("2026-11-30T06:00:00-03:00"), endMs: Date.parse("2026-11-30T06:10:00-03:00") };

    it("reads heart rate and distance records, with unit conversion", () => {
      const builder = new RunSeriesBuilder([run]);
      expect(builder.add(hr("2026-11-30 06:00:10 -0300", "140"))).toBe("added");
      expect(builder.add(distance("2026-11-30 06:00:00 -0300", "2026-11-30 06:00:30 -0300", "0.1", "km"))).toBe("added");
      expect(builder.result()[0]?.points).toEqual([[0, 140, 300]]);
    });

    it("tells apart ignored and invalid records", () => {
      const builder = new RunSeriesBuilder([run]);
      expect(builder.add(hr("2026-11-30 12:00:00 -0300", "140"))).toBe("ignored"); // outside the run
      expect(builder.add({ type: "HKQuantityTypeIdentifierStepCount", startDate: "2026-11-30 06:00:10 -0300" })).toBe("ignored");
      expect(builder.add(hr("2026-11-30 06:00:10 -0300", "abc"))).toBe("invalid");
      expect(builder.add(hr("2026-11-30 06:00:10 -0300", "140", "bpm"))).toBe("invalid");
      expect(builder.add(hr("nope", "140"))).toBe("invalid");
      expect(builder.add(distance("2026-11-30 06:00:00 -0300", "2026-11-30 06:00:30 -0300", "5", "furlong"))).toBe("invalid");
    });
  });
});

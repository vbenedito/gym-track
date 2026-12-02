import { describe, expect, it } from "vitest";
import { ingestDailyMetricSchema } from "@gym-track/contracts";
import { DailyMetricsAggregator, type XmlAttributes } from "../src";

const HRV = "HKQuantityTypeIdentifierHeartRateVariabilitySDNN";
const RHR = "HKQuantityTypeIdentifierRestingHeartRate";
const VO2 = "HKQuantityTypeIdentifierVO2Max";
const SLEEP = "HKCategoryTypeIdentifierSleepAnalysis";

const sample = (type: string, value: string, startDate: string, endDate = startDate): XmlAttributes => ({ type, value, startDate, endDate });
const sleep = (stage: string, startDate: string, endDate: string): XmlAttributes =>
  sample(SLEEP, `HKCategoryValueSleepAnalysis${stage}`, startDate, endDate);

function run(records: XmlAttributes[]) {
  const aggregator = new DailyMetricsAggregator();
  for (const record of records) aggregator.add(record);
  return aggregator.result();
}

describe("DailyMetricsAggregator", () => {
  it("averages HRV and resting HR per local day", () => {
    const [day] = run([
      sample(HRV, "40", "2026-11-30 03:00:00 -0300"),
      sample(HRV, "51", "2026-11-30 23:50:00 -0300"),
      sample(RHR, "52", "2026-11-30 09:00:00 -0300"),
      sample(RHR, "55", "2026-11-30 15:00:00 -0300"),
    ]);
    expect(day).toEqual({ date: "2026-11-30", hrvMs: 45.5, restingHr: 54, sleepMin: null, vo2max: null });
  });

  it("uses the latest VO2 max of the day", () => {
    const metrics = run([
      sample(VO2, "47.4", "2026-11-30 18:00:00 -0300"),
      sample(VO2, "47.0", "2026-11-30 08:00:00 -0300"),
    ]);
    expect(metrics[0]?.vo2max).toBe(47.4);
  });

  it("returns days sorted by date, only days with a value", () => {
    const metrics = run([
      sample(RHR, "50", "2026-12-02 09:00:00 -0300"),
      sample(RHR, "51", "2026-11-30 09:00:00 -0300"),
      sample("HKQuantityTypeIdentifierStepCount", "100", "2026-12-01 09:00:00 -0300"),
    ]);
    expect(metrics.map((m) => m.date)).toEqual(["2026-11-30", "2026-12-02"]);
    for (const metric of metrics) expect(ingestDailyMetricSchema.safeParse(metric).success).toBe(true);
  });

  it("sums only asleep stages and ignores InBed and Awake", () => {
    const [day] = run([
      sleep("InBed", "2026-11-29 22:00:00 -0300", "2026-11-30 07:00:00 -0300"),
      sleep("AsleepCore", "2026-11-29 23:00:00 -0300", "2026-11-30 02:00:00 -0300"),
      sleep("Awake", "2026-11-30 02:00:00 -0300", "2026-11-30 02:30:00 -0300"),
      sleep("AsleepDeep", "2026-11-30 02:30:00 -0300", "2026-11-30 04:00:00 -0300"),
      sleep("AsleepREM", "2026-11-30 04:00:00 -0300", "2026-11-30 06:00:00 -0300"),
    ]);
    expect(day).toMatchObject({ date: "2026-11-30", sleepMin: 180 + 90 + 120 });
  });

  it("assigns a night that crosses midnight to the wake date", () => {
    const metrics = run([sleep("AsleepCore", "2026-11-29 23:00:00 -0300", "2026-11-30 05:00:00 -0300")]);
    expect(metrics).toEqual([{ date: "2026-11-30", hrvMs: null, restingHr: null, sleepMin: 360, vo2max: null }]);
  });

  it("does not count overlapping samples from two sources twice", () => {
    const [day] = run([
      sleep("AsleepCore", "2026-11-29 23:00:00 -0300", "2026-11-30 05:00:00 -0300"), // watch
      sleep("Asleep", "2026-11-29 23:30:00 -0300", "2026-11-30 06:00:00 -0300"), // phone, shifted
      sleep("AsleepUnspecified", "2026-11-30 01:00:00 -0300", "2026-11-30 02:00:00 -0300"), // inside both
    ]);
    expect(day?.sleepMin).toBe(7 * 60); // 23:00 to 06:00
  });

  it("counts separate intervals and handles touching ones", () => {
    const [day] = run([
      sleep("AsleepCore", "2026-11-30 00:00:00 -0300", "2026-11-30 01:00:00 -0300"),
      sleep("AsleepCore", "2026-11-30 01:00:00 -0300", "2026-11-30 02:00:00 -0300"),
      sleep("AsleepCore", "2026-11-30 05:00:00 -0300", "2026-11-30 05:30:00 -0300"),
    ]);
    expect(day?.sleepMin).toBe(150);
  });

  it("caps sleep at 24 hours", () => {
    const [day] = run([sleep("AsleepCore", "2026-11-28 00:00:00 -0300", "2026-11-30 12:00:00 -0300")]);
    expect(day?.sleepMin).toBe(1440);
  });

  it("drops values outside the contract ranges", () => {
    expect(
      run([sample(HRV, "900", "2026-11-30 03:00:00 -0300"), sample(RHR, "5", "2026-11-30 03:00:00 -0300"), sample(VO2, "3", "2026-11-30 03:00:00 -0300")]),
    ).toEqual([]);
  });

  it("reports what it did with each record", () => {
    const aggregator = new DailyMetricsAggregator();
    expect(aggregator.add(sample(RHR, "50", "2026-11-30 09:00:00 -0300"))).toBe("added");
    expect(aggregator.add(sample(RHR, "5", "2026-11-30 09:00:00 -0300"))).toBe("ignored");
    expect(aggregator.add(sample("HKQuantityTypeIdentifierStepCount", "5", "2026-11-30 09:00:00 -0300"))).toBe("ignored");
    expect(aggregator.add(sleep("InBed", "2026-11-30 01:00:00 -0300", "2026-11-30 02:00:00 -0300"))).toBe("ignored");
    expect(aggregator.add(sample(RHR, "50", "bad date"))).toBe("invalid");
    expect(aggregator.add(sample(RHR, "", "2026-11-30 09:00:00 -0300"))).toBe("invalid");
    expect(aggregator.add(sleep("AsleepCore", "2026-11-30 03:00:00 -0300", "2026-11-30 02:00:00 -0300"))).toBe("invalid");
  });
});

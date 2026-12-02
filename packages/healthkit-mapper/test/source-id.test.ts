import { describe, expect, it } from "vitest";
import { sourceIdSchema } from "@gym-track/contracts";
import { fnv1a64, xmlSourceId } from "../src";

const workout = {
  activityType: "HKWorkoutActivityTypeRunning",
  startDate: "2026-11-30 06:00:00 -0300",
  endDate: "2026-11-30 06:45:00 -0300",
  sourceName: "Test Watch",
};

describe("fnv1a64", () => {
  it("matches the known FNV-1a 64-bit test vectors", () => {
    expect(fnv1a64("")).toBe("cbf29ce484222325");
    expect(fnv1a64("a")).toBe("af63dc4c8601ec8c");
    expect(fnv1a64("foobar")).toBe("85944171f73967e8");
  });
});

describe("xmlSourceId", () => {
  it("is stable and valid for the contract", () => {
    const id = xmlSourceId(workout);
    expect(id).toBe(xmlSourceId({ ...workout }));
    expect(id).toMatch(/^xml:[0-9a-f]{16}$/);
    expect(sourceIdSchema.safeParse(id).success).toBe(true);
  });

  it("changes when any identity field changes", () => {
    const id = xmlSourceId(workout);
    expect(xmlSourceId({ ...workout, activityType: "HKWorkoutActivityTypeWalking" })).not.toBe(id);
    expect(xmlSourceId({ ...workout, startDate: "2026-11-30 06:00:01 -0300" })).not.toBe(id);
    expect(xmlSourceId({ ...workout, endDate: "2026-11-30 06:45:01 -0300" })).not.toBe(id);
    expect(xmlSourceId({ ...workout, sourceName: "Test Phone" })).not.toBe(id);
  });

  it("works without a source name and with non-ASCII names", () => {
    const { sourceName: _name, ...withoutName } = workout;
    expect(xmlSourceId(withoutName)).toMatch(/^xml:[0-9a-f]{16}$/);
    expect(xmlSourceId({ ...workout, sourceName: "Relógio de João ⌚" })).toMatch(/^xml:[0-9a-f]{16}$/);
  });

  it("does not mix up fields that sit next to each other", () => {
    const a = xmlSourceId({ ...workout, activityType: "AB", startDate: "C" });
    const b = xmlSourceId({ ...workout, activityType: "A", startDate: "BC" });
    expect(a).not.toBe(b);
  });
});

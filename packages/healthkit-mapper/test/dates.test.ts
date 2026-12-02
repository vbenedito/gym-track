import { describe, expect, it } from "vitest";
import { parseHealthDate } from "../src";

describe("parseHealthDate", () => {
  it("converts to ISO 8601 with the offset", () => {
    const date = parseHealthDate("2026-11-30 06:00:00 -0300");
    expect(date).toEqual({ iso: "2026-11-30T06:00:00-03:00", localDate: "2026-11-30", epochMs: Date.UTC(2026, 10, 30, 9) });
  });

  it("uses the offset of the record for the local date, not the UTC date", () => {
    // 23:30 at -03:00 is already the next day in UTC.
    expect(parseHealthDate("2026-11-30 23:30:00 -0300")?.localDate).toBe("2026-11-30");
    // 00:30 at +0900 is still the day before in UTC.
    expect(parseHealthDate("2026-12-01 00:30:00 +0900")?.localDate).toBe("2026-12-01");
  });

  it("handles positive and half-hour offsets", () => {
    const date = parseHealthDate("2026-01-15 08:15:30 +0530");
    expect(date?.iso).toBe("2026-01-15T08:15:30+05:30");
    expect(date?.epochMs).toBe(Date.UTC(2026, 0, 15, 2, 45, 30));
  });

  it("accepts a leap day", () => {
    expect(parseHealthDate("2028-02-29 10:00:00 +0000")?.localDate).toBe("2028-02-29");
  });

  it.each([
    undefined,
    "",
    "not a date",
    "2026-11-30T06:00:00-03:00",
    "2026-11-30 06:00:00",
    "2026-13-01 06:00:00 -0300",
    "2026-02-30 06:00:00 -0300",
    "2027-02-29 06:00:00 +0000",
    "2026-11-30 24:00:00 -0300",
    "2026-11-30 06:60:00 -0300",
    "2026-11-30 06:00:00 -2460",
    "2026-00-10 06:00:00 -0300",
  ])("returns null for %j", (text) => {
    expect(parseHealthDate(text)).toBeNull();
  });
});

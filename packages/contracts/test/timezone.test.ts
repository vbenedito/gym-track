import { describe, expect, it } from "vitest";
import { timezoneSchema } from "../src";

describe("timezoneSchema", () => {
  it.each(["America/Sao_Paulo", "Europe/Lisbon", "UTC"])("accepts %s", (tz) => {
    expect(timezoneSchema.safeParse(tz).success).toBe(true);
  });

  it.each(["", "Mars/Olympus_Mons", "not a zone", "x".repeat(65)])("rejects %j", (tz) => {
    expect(timezoneSchema.safeParse(tz).success).toBe(false);
  });
});

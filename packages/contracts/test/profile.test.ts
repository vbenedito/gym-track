import { describe, expect, it } from "vitest";
import { profileSchema, signupMetadataSchema, updatePreferencesSchema } from "../src";

const validProfile = {
  userId: "6f1c2a8e-3b5d-4c7e-9f10-2a3b4c5d6e7f",
  locale: "pt-BR",
  timezone: "America/Sao_Paulo",
  consentAt: null,
  consentVersion: null,
  createdAt: "2026-12-01T19:24:00.123456+00:00",
};

describe("profileSchema", () => {
  it("accepts a profile without consent", () => {
    expect(profileSchema.parse(validProfile)).toEqual(validProfile);
  });

  it("accepts a profile with consent", () => {
    const withConsent = { ...validProfile, consentAt: "2026-12-01T19:30:00+00:00", consentVersion: "2026-12-01" };
    expect(profileSchema.safeParse(withConsent).success).toBe(true);
  });

  it("rejects an unknown locale", () => {
    expect(profileSchema.safeParse({ ...validProfile, locale: "de" }).success).toBe(false);
  });
});

describe("signupMetadataSchema", () => {
  it("needs both locale and timezone", () => {
    expect(signupMetadataSchema.safeParse({ locale: "en", timezone: "UTC" }).success).toBe(true);
    expect(signupMetadataSchema.safeParse({ locale: "en" }).success).toBe(false);
  });
});

describe("updatePreferencesSchema", () => {
  it("accepts a partial update", () => {
    expect(updatePreferencesSchema.safeParse({ timezone: "Europe/Lisbon" }).success).toBe(true);
  });

  it("rejects an empty update", () => {
    expect(updatePreferencesSchema.safeParse({}).success).toBe(false);
  });

  it("drops consent fields, so they can't be set this way", () => {
    const parsed = updatePreferencesSchema.parse({ locale: "en", consentAt: "2026-12-01T00:00:00Z" });
    expect(parsed).toEqual({ locale: "en" });
  });
});

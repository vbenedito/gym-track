import { describe, expect, it } from "vitest";
import { CONSENT_VERSION, giveConsentRequestSchema, hasValidConsent } from "../src";

describe("hasValidConsent", () => {
  it("is true only for the current version with a consent date", () => {
    expect(hasValidConsent({ consentAt: "2026-12-01T12:00:00+00:00", consentVersion: CONSENT_VERSION })).toBe(true);
  });

  it("is false without a consent date", () => {
    expect(hasValidConsent({ consentAt: null, consentVersion: CONSENT_VERSION })).toBe(false);
  });

  it("is false for an older version", () => {
    expect(hasValidConsent({ consentAt: "2025-01-01T00:00:00+00:00", consentVersion: "2025-01-01" })).toBe(false);
  });

  it("is false without a profile", () => {
    expect(hasValidConsent(null)).toBe(false);
    expect(hasValidConsent(undefined)).toBe(false);
  });
});

describe("giveConsentRequestSchema", () => {
  it("only accepts the current version", () => {
    expect(giveConsentRequestSchema.safeParse({ version: CONSENT_VERSION }).success).toBe(true);
    expect(giveConsentRequestSchema.safeParse({ version: "2020-01-01" }).success).toBe(false);
  });
});

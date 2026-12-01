import { describe, expect, it } from "vitest";
import { toProfile } from "../src";

describe("toProfile", () => {
  it("maps a row to the shared contract", () => {
    expect(
      toProfile({
        user_id: "6f1c2a8e-3b5d-4c7e-9f10-2a3b4c5d6e7f",
        locale: "pt-BR",
        timezone: "America/Sao_Paulo",
        consent_at: null,
        consent_version: null,
        created_at: "2026-12-01T19:24:00.123456+00:00",
      }),
    ).toEqual({
      userId: "6f1c2a8e-3b5d-4c7e-9f10-2a3b4c5d6e7f",
      locale: "pt-BR",
      timezone: "America/Sao_Paulo",
      consentAt: null,
      consentVersion: null,
      createdAt: "2026-12-01T19:24:00.123456+00:00",
    });
  });

  it("throws on a row that breaks the contract", () => {
    expect(() =>
      toProfile({
        user_id: "not-a-uuid",
        locale: "en",
        timezone: "UTC",
        consent_at: null,
        consent_version: null,
        created_at: "2026-12-01T19:24:00Z",
      }),
    ).toThrow();
  });
});

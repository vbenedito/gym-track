import { describe, expect, it } from "vitest";
import { isLocale, localeSchema, matchLocale } from "../src";

describe("localeSchema", () => {
  it("accepts the supported locales", () => {
    expect(localeSchema.parse("en")).toBe("en");
    expect(localeSchema.parse("pt-BR")).toBe("pt-BR");
  });

  it("rejects other values", () => {
    expect(isLocale("pt")).toBe(false);
    expect(isLocale("es")).toBe(false);
    expect(isLocale(undefined)).toBe(false);
  });
});

describe("matchLocale", () => {
  it.each([
    ["pt-BR,pt;q=0.9,en;q=0.8", "pt-BR"],
    ["pt-PT", "pt-BR"],
    ["pt", "pt-BR"],
    ["en-US,en;q=0.9", "en"],
    ["es-ES,pt;q=0.8,en;q=0.5", "pt-BR"],
    ["en;q=0.5,pt-BR;q=0.9", "pt-BR"],
    ["fr-FR", "en"],
    ["pt;q=0,en", "en"],
    ["", "en"],
    [null, "en"],
  ])("maps %j to %s", (input, expected) => {
    expect(matchLocale(input)).toBe(expected);
  });
});

import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import ptBR from "../messages/pt-BR.json";

type Messages = { [key: string]: string | Messages };

function flatten(messages: Messages, prefix = ""): Record<string, string> {
  return Object.entries(messages).reduce<Record<string, string>>((acc, [key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return typeof value === "string" ? { ...acc, [path]: value } : { ...acc, ...flatten(value, path) };
  }, {});
}

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("translations", () => {
  const enFlat = flatten(en);
  const ptFlat = flatten(ptBR);

  it("pt-BR has exactly the same keys as English", () => {
    expect(Object.keys(ptFlat).sort()).toEqual(Object.keys(enFlat).sort());
  });

  it("no translation is empty", () => {
    for (const [key, value] of Object.entries({ ...enFlat, ...ptFlat })) {
      expect(value.trim(), key).not.toBe("");
    }
  });

  it("placeholders match between languages", () => {
    for (const key of Object.keys(enFlat)) {
      expect(placeholders(ptFlat[key] ?? ""), key).toEqual(placeholders(enFlat[key] ?? ""));
    }
  });
});

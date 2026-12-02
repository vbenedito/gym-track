import { describe, expect, it } from "vitest";
import { validateImportFile } from "@/lib/import/validate-file";

describe("validateImportFile", () => {
  it("accepts a non-empty .xml file, in any letter case", () => {
    expect(validateImportFile({ name: "export.xml", size: 10 })).toBeNull();
    expect(validateImportFile({ name: "EXPORT.XML", size: 10 })).toBeNull();
  });

  it("rejects other extensions, like the zip file", () => {
    expect(validateImportFile({ name: "export.zip", size: 10 })).toBe("notXml");
    expect(validateImportFile({ name: "export.xml.txt", size: 10 })).toBe("notXml");
  });

  it("rejects an empty file", () => {
    expect(validateImportFile({ name: "export.xml", size: 0 })).toBe("empty");
  });
});

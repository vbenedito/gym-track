export type FileProblem = "notXml" | "empty";

/** Checks a chosen file before the import starts. Returns null when it looks fine. */
export function validateImportFile(file: { name: string; size: number }): FileProblem | null {
  if (!file.name.toLowerCase().endsWith(".xml")) return "notXml";
  if (file.size === 0) return "empty";
  return null;
}

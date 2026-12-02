const FNV_OFFSET_BASIS = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;

/**
 * FNV-1a 64-bit hash of a string, as 16 hex characters.
 * Pure TypeScript (no crypto import), so it runs in Node and in a Web Worker.
 */
export function fnv1a64(text: string): string {
  let hash = FNV_OFFSET_BASIS;
  for (let i = 0; i < text.length; i++) {
    hash ^= BigInt(text.charCodeAt(i));
    hash = BigInt.asUintN(64, hash * FNV_PRIME);
  }
  return hash.toString(16).padStart(16, "0");
}

export interface WorkoutIdentity {
  activityType: string;
  /** Start and end as epoch milliseconds. */
  startMs: number;
  endMs: number;
  sourceName?: string | undefined;
}

/**
 * Stable id for a workout in the XML export (which has no UUIDs): "xml:<16 hex>".
 * The same workout always gives the same id, so importing a file twice does not create duplicates.
 * The times are epoch milliseconds, so the same instant gives the same id even if the export wrote it
 * with another time-zone offset (for example after the user travelled).
 */
export function xmlSourceId({ activityType, startMs, endMs, sourceName }: WorkoutIdentity): string {
  return `xml:${fnv1a64([activityType, String(startMs), String(endMs), sourceName ?? ""].join("\u001f"))}`;
}

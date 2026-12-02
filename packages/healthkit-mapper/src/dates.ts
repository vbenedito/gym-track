/** A date from the XML export, e.g. "2026-11-30 06:00:00 -0300". */
const HEALTH_DATE = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/;

export interface HealthDate {
  /** ISO 8601 with the original offset, e.g. "2026-11-30T06:00:00-03:00". */
  iso: string;
  /** Calendar date in the record's own offset, e.g. "2026-11-30". */
  localDate: string;
  /** Milliseconds since the Unix epoch. */
  epochMs: number;
}

/**
 * Parse an Apple Health date. The local date comes from the record's own offset,
 * never from the machine time zone. Returns null for anything invalid.
 */
export function parseHealthDate(text: string | undefined): HealthDate | null {
  const epochMs = parseHealthTime(text);
  if (epochMs === null) return null;
  // The text is valid here, so slicing is safe.
  const t = text as string;
  return {
    iso: `${t.slice(0, 10)}T${t.slice(11, 19)}${t.slice(20, 23)}:${t.slice(23, 25)}`,
    localDate: t.slice(0, 10),
    epochMs,
  };
}

/** Like parseHealthDate, but only returns the epoch milliseconds. Cheaper for millions of records. */
export function parseHealthTime(text: string | undefined): number | null {
  if (text === undefined) return null;
  const m = HEALTH_DATE.exec(text);
  if (!m) return null;

  const [year, month, day, hour, minute, second, offsetHour, offsetMinute] = [1, 2, 3, 4, 5, 6, 8, 9].map((i) => Number(m[i]));
  if (year! < 1000 || month! < 1 || month! > 12 || hour! > 23 || minute! > 59 || second! > 59) return null;
  if (offsetHour! > 23 || offsetMinute! > 59) return null;

  const utcMs = Date.UTC(year!, month! - 1, day!, hour!, minute!, second!);
  // Rejects days like February 30, which Date.UTC would silently roll over.
  if (day! < 1 || new Date(utcMs).getUTCDate() !== day) return null;

  const offsetMs = (offsetHour! * 60 + offsetMinute!) * 60_000 * (m[7] === "-" ? -1 : 1);
  return utcMs - offsetMs;
}

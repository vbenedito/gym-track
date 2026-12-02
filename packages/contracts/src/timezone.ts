import { z } from "zod";

export const DEFAULT_TIMEZONE = "UTC";

/** True when the runtime knows this IANA time zone name (e.g. "America/Sao_Paulo"). */
export function isValidTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const timezoneSchema = z
  .string()
  .min(1)
  .max(64)
  .refine(isValidTimezone, { message: "Unknown IANA time zone" });

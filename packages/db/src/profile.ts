import type { Profile } from "@gym-track/contracts";
import { profileSchema } from "@gym-track/contracts";
import type { Database } from "./database.types";

export type ProfileRow = Database["public"]["Tables"]["profiles"]["Row"];

/** Maps a database row (snake_case) to the shared Profile contract (camelCase), with validation. */
export function toProfile(row: ProfileRow): Profile {
  return profileSchema.parse({
    userId: row.user_id,
    locale: row.locale,
    timezone: row.timezone,
    consentAt: row.consent_at,
    consentVersion: row.consent_version,
    createdAt: row.created_at,
  });
}

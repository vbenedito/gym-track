import { z } from "zod";

/**
 * Version of the health data consent text the user agrees to.
 * Bump it when the consent text or the privacy policy changes in a material way:
 * users with an older version are sent back to the consent screen.
 *
 * The database checks the version too: public.has_consent() has this value as a literal.
 * Bumping it REQUIRES a new migration that updates has_consent() (a test fails if they differ).
 */
export const CONSENT_VERSION = "2026-12-01";

export const giveConsentRequestSchema = z.object({
  version: z.literal(CONSENT_VERSION),
});
export type GiveConsentRequest = z.infer<typeof giveConsentRequestSchema>;

/** A user has valid consent when they agreed to the current version. */
export function hasValidConsent(
  profile: { consentAt: string | null; consentVersion: string | null } | null | undefined,
): boolean {
  return Boolean(profile?.consentAt) && profile?.consentVersion === CONSENT_VERSION;
}

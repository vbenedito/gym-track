import { z } from "zod";
import { localeSchema } from "./locale";
import { timezoneSchema } from "./timezone";

/** The user's profile as the API and clients see it (camelCase). */
export const profileSchema = z.object({
  userId: z.uuid(),
  locale: localeSchema,
  timezone: timezoneSchema,
  consentAt: z.iso.datetime({ offset: true }).nullable(),
  consentVersion: z.string().min(1).nullable(),
  createdAt: z.iso.datetime({ offset: true }),
});
export type Profile = z.infer<typeof profileSchema>;

/**
 * Sent as user metadata on sign-up. A database trigger copies it into the profile row.
 * The trigger also falls back to safe defaults, so a bad value never blocks sign-up.
 */
export const signupMetadataSchema = z.object({
  locale: localeSchema,
  timezone: timezoneSchema,
});
export type SignupMetadata = z.infer<typeof signupMetadataSchema>;

/** Fields the user can change on their own profile. Consent is not one of them. */
export const updatePreferencesSchema = z
  .object({
    locale: localeSchema,
    timezone: timezoneSchema,
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, { message: "Nothing to update" });
export type UpdatePreferences = z.infer<typeof updatePreferencesSchema>;

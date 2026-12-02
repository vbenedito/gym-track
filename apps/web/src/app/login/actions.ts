"use server";

import { DEFAULT_TIMEZONE, localeSchema, timezoneSchema } from "@gym-track/contracts";
import { z } from "zod";
import { getRequestOrigin } from "@/lib/request-origin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type MagicLinkState =
  | { status: "idle" }
  | { status: "sent"; email: string }
  | { status: "error"; error: "invalidEmail" | "sendFailed" };

const magicLinkFormSchema = z.object({
  email: z.email().max(320),
  locale: localeSchema,
  // A missing or unknown browser time zone must not block sign-in.
  timezone: timezoneSchema.catch(DEFAULT_TIMEZONE),
});

export async function sendMagicLinkAction(_prev: MagicLinkState, formData: FormData): Promise<MagicLinkState> {
  const parsed = magicLinkFormSchema.safeParse({
    email: String(formData.get("email") ?? "").trim(),
    locale: formData.get("locale"),
    timezone: formData.get("timezone"),
  });
  if (!parsed.success) return { status: "error", error: "invalidEmail" };

  const { email, locale, timezone } = parsed.data;
  const supabase = await createSupabaseServerClient();

  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: {
      shouldCreateUser: true,
      emailRedirectTo: `${await getRequestOrigin()}/auth/callback`,
      // Only used on sign-up: the database trigger copies it into the new profile.
      data: { locale, timezone },
    },
  });

  if (error) {
    console.error("signInWithOtp failed", { status: error.status, code: error.code });
    return { status: "error", error: "sendFailed" };
  }
  return { status: "sent", email };
}

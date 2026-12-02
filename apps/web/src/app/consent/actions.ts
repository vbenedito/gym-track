"use server";

import { giveConsentRequestSchema } from "@gym-track/contracts";
import { redirect } from "next/navigation";
import { ROUTES } from "@/lib/access";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type ConsentState = { status: "idle" } | { status: "error"; error: "required" | "saveFailed" };

/**
 * Records consent. The client only sends the version: the database sets consent_at
 * from its own clock (trigger), and users can't write consent_at directly.
 */
export async function giveConsentAction(_prev: ConsentState, formData: FormData): Promise<ConsentState> {
  if (formData.get("agree") !== "on") return { status: "error", error: "required" };

  const parsed = giveConsentRequestSchema.safeParse({ version: formData.get("version") });
  // An old version means the page is stale: reload it so the user sees the current text.
  if (!parsed.success) redirect(ROUTES.consent);

  const supabase = await createSupabaseServerClient();
  const { data: auth } = await supabase.auth.getClaims();
  const userId = auth?.claims?.sub;
  if (!userId) redirect(ROUTES.login);

  const { data, error } = await supabase
    .from("profiles")
    .update({ consent_version: parsed.data.version })
    .eq("user_id", userId)
    .select("consent_at")
    .single();

  if (error || !data?.consent_at) {
    console.error("Saving consent failed", { code: error?.code });
    return { status: "error", error: "saveFailed" };
  }

  redirect(ROUTES.dashboard);
}

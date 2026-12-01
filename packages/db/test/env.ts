/**
 * Connection settings for the local Supabase stack.
 * `supabase status -o env` prints them; CI exports them before the tests run.
 */
export function readLocalSupabaseEnv() {
  const url = process.env.SUPABASE_URL;
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  const secretKey = process.env.SUPABASE_SECRET_KEY;

  if (!url || !publishableKey || !secretKey) {
    throw new Error(
      "Missing SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY or SUPABASE_SECRET_KEY. " +
        "Start the local stack and export them (see README: Running tests).",
    );
  }

  const host = new URL(url).hostname;
  if (host !== "127.0.0.1" && host !== "localhost") {
    // These tests create and delete users. Never point them at a hosted project.
    throw new Error(`Integration tests only run against a local Supabase. Got ${url}`);
  }

  return { url, publishableKey, secretKey };
}

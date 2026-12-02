#!/usr/bin/env node
/**
 * End-to-end smoke test of the magic link flow against a LOCAL Supabase stack and a running web app.
 *
 *   1. Request a magic link (PKCE) like the login form does, with locale + timezone metadata.
 *   2. Read the email from Mailpit and open the link (Supabase verifies it and redirects).
 *   3. Follow the redirect into our /auth/callback route -> expect /consent (no consent yet).
 *   4. Check the consent gate: /dashboard redirects to /consent.
 *   5. Give consent, then check /dashboard renders and /consent redirects to the dashboard.
 *   6. POST a small synthetic batch to /api/ingest (same-origin, with the session cookie): 200 with
 *      inserted counts; again: everything skipped; cross-origin: 403. Then /dashboard lists the run.
 *   7. Sign in again with a second magic link -> expect the dashboard directly.
 *
 * Needs: SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY (local), app on APP_URL (default http://localhost:3000),
 * Mailpit on MAILPIT_URL (default http://127.0.0.1:54324). Uses a synthetic email; no real data.
 */
import { createServerClient } from "@supabase/ssr";
import { randomUUID } from "node:crypto";

const SUPABASE_URL = mustGet("SUPABASE_URL");
const PUBLISHABLE_KEY = mustGet("SUPABASE_PUBLISHABLE_KEY");
const APP_URL = process.env.APP_URL ?? "http://localhost:3000";
const MAILPIT_URL = process.env.MAILPIT_URL ?? "http://127.0.0.1:54324";
const CONSENT_VERSION = "2026-12-01"; // keep in sync with packages/contracts/src/consent.ts

for (const url of [SUPABASE_URL, APP_URL, MAILPIT_URL]) {
  const host = new URL(url).hostname;
  if (host !== "localhost" && host !== "127.0.0.1") throw new Error(`Local only. Refusing ${url}`);
}

function mustGet(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

function step(message) {
  console.log(`- ${message}`);
}

function assert(condition, message) {
  if (!condition) throw new Error(`FAILED: ${message}`);
}

/** A tiny cookie jar shared by the Supabase client and our HTTP requests (acts as one browser). */
const jar = new Map();
const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
function storeSetCookies(response) {
  for (const raw of response.headers.getSetCookie()) {
    const [pair, ...attrs] = raw.split(";");
    const index = pair.indexOf("=");
    const name = pair.slice(0, index).trim();
    const value = pair.slice(index + 1).trim();
    const expired = attrs.some((a) => /max-age=0\b/i.test(a.trim())) || value === "";
    if (expired) jar.delete(name);
    else jar.set(name, value);
  }
}

const supabase = createServerClient(SUPABASE_URL, PUBLISHABLE_KEY, {
  cookies: {
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    setAll: (cookies) => {
      for (const { name, value } of cookies) {
        if (value) jar.set(name, value);
        else jar.delete(name);
      }
    },
  },
});

async function appGet(path) {
  const response = await fetch(new URL(path, APP_URL), { redirect: "manual", headers: { cookie: cookieHeader() } });
  storeSetCookies(response);
  return response;
}

function locationPath(response) {
  const location = response.headers.get("location");
  return location ? new URL(location, APP_URL).pathname + new URL(location, APP_URL).search : null;
}

async function appPost(path, body, headers = {}) {
  const response = await fetch(new URL(path, APP_URL), {
    method: "POST",
    redirect: "manual",
    headers: { cookie: cookieHeader(), "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  storeSetCookies(response);
  return response;
}

async function waitForMagicLink(email, notBefore) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const list = await (await fetch(`${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`)).json();
    const message = (list.messages ?? []).find((m) => new Date(m.Created).getTime() >= notBefore);
    if (message) {
      const full = await (await fetch(`${MAILPIT_URL}/api/v1/message/${message.ID}`)).json();
      const match = /href="([^"]*\/auth\/v1\/verify[^"]*)"/.exec(full.HTML ?? "") ?? /(http\S*\/auth\/v1\/verify\S*)/.exec(full.Text ?? "");
      if (match) return match[1].replaceAll("&amp;", "&");
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No magic link email for ${email}`);
}

async function signInWithMagicLink(email, metadata) {
  const sentAt = Date.now() - 1000;
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: true, emailRedirectTo: `${APP_URL}/auth/callback`, data: metadata },
  });
  assert(!error, `signInWithOtp: ${error?.message}`);
  assert([...jar.keys()].some((k) => k.endsWith("-code-verifier")), "PKCE code verifier cookie was stored");

  const link = await waitForMagicLink(email, sentAt);
  step("magic link email received in Mailpit");

  // Supabase verifies the token and redirects to our callback with ?code=...
  const verify = await fetch(link, { redirect: "manual" });
  const callback = verify.headers.get("location");
  assert(callback?.startsWith(`${APP_URL}/auth/callback?code=`), `verify redirected to our callback (got ${callback})`);

  const response = await appGet(callback);
  assert(response.status === 307 || response.status === 303, `callback redirects (got ${response.status})`);
  assert([...jar.keys()].some((k) => /-auth-token(\.\d+)?$/.test(k)), "session cookie set by the callback");
  return locationPath(response);
}

const email = `smoke-${randomUUID()}@example.test`;
console.log(`Smoke test: magic link flow for ${email}`);

let target = await signInWithMagicLink(email, { locale: "pt-BR", timezone: "America/Sao_Paulo" });
assert(target === "/consent", `new user lands on /consent (got ${target})`);
step("sign-up via magic link -> /consent");

let response = await appGet("/dashboard");
assert(locationPath(response) === "/consent", `dashboard is blocked before consent (got ${response.status} ${locationPath(response)})`);
step("dashboard blocked before consent");

response = await appGet("/consent");
assert(response.status === 200, `consent page renders (got ${response.status})`);
const consentHtml = await response.text();
assert(consentHtml.includes('lang="pt-BR"'), "UI uses the locale from sign-up (pt-BR)");
step("consent page renders in pt-BR");

const { data: claims } = await supabase.auth.getClaims();
const userId = claims?.claims?.sub;
assert(userId, "session belongs to a user");

// Same update the consent form's server action makes.
const { data: profile, error: profileError } = await supabase
  .from("profiles")
  .update({ consent_version: CONSENT_VERSION })
  .eq("user_id", userId)
  .select("locale, timezone, consent_at, consent_version")
  .single();
assert(!profileError, `give consent: ${profileError?.message}`);
assert(profile.locale === "pt-BR" && profile.timezone === "America/Sao_Paulo", "profile stores locale and timezone");
assert(profile.consent_at && profile.consent_version === CONSENT_VERSION, "consent date and version stored");
step("consent stored with date and version; locale + timezone stored");

response = await appGet("/dashboard");
assert(response.status === 200, `dashboard renders after consent (got ${response.status} ${locationPath(response)})`);
assert((await response.text()).includes("Painel"), "dashboard shows the pt-BR title");
step("dashboard reachable after consent");

response = await appGet("/consent");
assert(locationPath(response) === "/dashboard", "consent page sends consented users to the dashboard");

// Health data ingest, end to end. Synthetic data only. These requests send no email, so the
// magic link rate limit (auth.email.max_frequency) does not apply to them.
const APP_ORIGIN = new URL(APP_URL).origin;
const batch = {
  workouts: [
    {
      source: "xml",
      sourceId: "smoke-run-1",
      kind: "run",
      activityType: "HKWorkoutActivityTypeRunning",
      startAt: "2026-11-01T08:00:00-03:00",
      endAt: "2026-11-01T08:30:00-03:00",
      durationS: 1800,
      distanceM: 5000,
      energyKcal: 300,
      avgHr: 150,
      maxHr: 170,
    },
    {
      source: "xml",
      sourceId: "smoke-gym-1",
      kind: "gym",
      activityType: "HKWorkoutActivityTypeTraditionalStrengthTraining",
      startAt: "2026-10-30T08:00:00-03:00",
      endAt: "2026-10-30T09:00:00-03:00",
      durationS: 3600,
      distanceM: null,
      energyKcal: null,
      avgHr: null,
      maxHr: null,
    },
  ],
  dailyMetrics: [{ date: "2026-11-01", hrvMs: 55, restingHr: 52, sleepMin: 420, vo2max: null }],
  series: [{ source: "xml", workoutSourceId: "smoke-run-1", points: [[0, 140, 360], [30, 150, 355], [60, null, 350]] }],
};
const counts = (inserted, updated, skipped) => ({ inserted, updated, skipped });

response = await appGet("/dashboard");
assert(!(await response.text()).includes("5,00 km"), "dashboard has no run before the ingest");

response = await appPost("/api/ingest", batch, { origin: APP_ORIGIN });
assert(response.status === 200, `ingest returns 200 (got ${response.status})`);
assert(
  JSON.stringify(await response.json()) ===
    JSON.stringify({ workouts: counts(2, 0, 0), dailyMetrics: counts(1, 0, 0), series: counts(1, 0, 0) }),
  "first ingest inserts 2 workouts, 1 daily metric and 1 series",
);
step("POST /api/ingest (same origin) -> 200, everything inserted");

response = await appPost("/api/ingest", batch, { origin: APP_ORIGIN });
assert(response.status === 200, `second ingest returns 200 (got ${response.status})`);
assert(
  JSON.stringify(await response.json()) ===
    JSON.stringify({ workouts: counts(0, 0, 2), dailyMetrics: counts(0, 0, 1), series: counts(0, 0, 1) }),
  "second ingest skips everything (idempotent)",
);
step("same batch again -> everything skipped");

response = await appPost("/api/ingest", batch, { origin: "https://evil.example" });
assert(response.status === 403, `cross-origin ingest is rejected (got ${response.status})`);
step("cross-origin POST /api/ingest -> 403");

response = await appGet("/dashboard");
assert(response.status === 200, `dashboard renders with workouts (got ${response.status})`);
const dashboardHtml = await response.text();
assert(dashboardHtml.includes("Corrida"), "dashboard lists the run (pt-BR label)");
assert(dashboardHtml.includes("5,00 km"), "dashboard shows the run distance (pt-BR number format)");
step("dashboard lists the ingested run");

// Sign out locally and sign in again: an existing user with consent goes straight to the dashboard.
jar.clear();
await new Promise((r) => setTimeout(r, 2000)); // auth.email.max_frequency allows one email per second per address
target = await signInWithMagicLink(email, { locale: "en", timezone: "UTC" });
assert(target === "/dashboard", `returning user lands on /dashboard (got ${target})`);
step("sign-in again via magic link -> /dashboard");

console.log("Smoke test passed.");

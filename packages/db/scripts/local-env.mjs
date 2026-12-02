#!/usr/bin/env node
// Prints env vars for the local Supabase stack, read from `supabase status -o json`.
//
//   node scripts/local-env.mjs          -> SUPABASE_URL=... (for integration tests)
//   node scripts/local-env.mjs --web    -> NEXT_PUBLIC_SUPABASE_URL=... (for apps/web/.env.local)
//
// Local keys are the CLI's fixed development keys, not secrets. Never use this for a hosted project.
import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const raw = execFileSync("pnpm", ["exec", "supabase", "status", "-o", "json"], {
  cwd: packageDir,
  encoding: "utf8",
  stdio: ["ignore", "pipe", "inherit"],
});

// The CLI may print notices before the JSON object.
const status = JSON.parse(raw.slice(raw.indexOf("{")));

function pick(...names) {
  for (const name of names) {
    if (status[name]) return status[name];
  }
  throw new Error(`supabase status has none of: ${names.join(", ")}. Keys found: ${Object.keys(status).join(", ")}`);
}

const url = pick("API_URL");
const publishableKey = pick("PUBLISHABLE_KEY", "ANON_KEY");
const secretKey = pick("SECRET_KEY", "SERVICE_ROLE_KEY");

const lines = process.argv.includes("--web")
  ? [`NEXT_PUBLIC_SUPABASE_URL=${url}`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${publishableKey}`]
  : [`SUPABASE_URL=${url}`, `SUPABASE_PUBLISHABLE_KEY=${publishableKey}`, `SUPABASE_SECRET_KEY=${secretKey}`];

process.stdout.write(lines.join("\n") + "\n");

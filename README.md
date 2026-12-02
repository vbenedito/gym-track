# gym-track

An AI workout assistant for Apple Watch users. Version 1 covers **running and the gym**: it reads your training data, shows your progress and plans your week.

It is also an AI engineering portfolio project, so the repo puts weight on clear structure, tests and safety rules in code.

> **Status:** Apple Health XML import ([#2](https://github.com/vbenedito/gym-track/issues/2)) on top of the walking skeleton ([#1](https://github.com/vbenedito/gym-track/issues/1)). You can sign up with an email magic link, give consent for health data, import your Apple Health export and see your latest workouts on the dashboard. The iOS sync, metrics and the AI planner come in later tickets.

## Repository layout

```
apps/
  web/                 Next.js (App Router). UI + /api route handlers (the API for web and the future iOS app)
packages/
  contracts/           Shared Zod schemas and constants (profile, locale, timezone, consent version, ingest format)
  db/                  Supabase config, SQL migrations (profiles, workouts, workout_series, daily_metrics, ingest_batch), generated types, RLS tests
  engine/              Pure TypeScript training logic, no I/O (empty for now)
  agent/               LLM agent: tools, prompts, planner (empty for now)
  healthkit-mapper/    Apple Health export.xml -> ingest format. Streaming parser, workout / daily metric / run series mappers, batch splitter. Runs in Node and in a Web Worker
  evals/               Synthetic athletes and eval runner (empty for now)
```

Tooling: pnpm workspaces, Turborepo, TypeScript (strict), ESLint, Vitest. The iOS app (`apps/mobile`, Expo) comes in #19.

## Key decisions

- **Auth:** Supabase Auth with email magic links (PKCE). Sign in with Apple comes in #19.
- **Consent (LGPD):** health data is sensitive personal data. `profiles.consent_at` and `profiles.consent_version` record consent.
  - Users can only write `consent_version`. A database trigger sets `consent_at` from the server clock, so the client can't fake the date.
  - Every app page checks consent on the server. The proxy only checks if you are signed in.
  - `public.has_consent()` is ready for future data tables: their insert policies will require it, so ingest is blocked in the database too.
  - Bump `CONSENT_VERSION` in `packages/contracts` when the consent text changes. Users with an older version see the consent screen again.
- **Row-level security:** every user table has `user_id` with `on delete cascade` from `auth.users`, RLS policies with `(select auth.uid()) = user_id`, and **explicit grants**. Supabase no longer exposes new tables to the Data API automatically, and `auto_expose_new_tables` is off locally too.
- **i18n: [next-intl](https://next-intl.dev).** It is built for the App Router (Server Components, Server Actions, proxy) and checks message keys at compile time. URLs have no locale prefix: the app is behind sign-in, so `/pt-BR/...` URLs add routing work without SEO value. The locale comes from a cookie that is synced with `profiles.locale`, with the browser's `Accept-Language` as the fallback.
- **Timezone:** the browser's IANA time zone is sent at sign-up and stored on the profile. The weekly plan job will use it later.

## Import Apple Health data

1. On your iPhone, open the **Health** app, tap your profile picture, then tap **Export All Health Data**.
2. Save the ZIP file to your computer and unzip it.
3. Sign in to gym-track, open `/import` and choose the `export.xml` file.

**Privacy:** the file is parsed in a Web Worker in your browser. Only summaries are sent to the server: workouts, daily metrics, and heart rate and pace every 30 seconds for each run. The raw XML is never uploaded.

**Importing again is safe.** Every record has a stable id, so the same data is not saved twice. A workout id is a hash of the activity type, the start and end time (as an instant, so a time-zone change does not matter) and the source name. A daily metric is identified by its date. Records that did not change are counted as "unchanged".

## API

`POST /api/ingest` saves workouts, daily metrics and run series for the signed-in user. The body is the shared `IngestRequest` from `packages/contracts`.

- Auth: the cookie session, same-origin only. Cross-origin requests are rejected. Bearer auth for the iOS app comes in #20.
- Consent is required (current `CONSENT_VERSION`).
- Limits: at most 500 items per request and 2 MB per body. The web import splits big files into batches.
- Response (`200`): counts of `inserted`, `updated` and `skipped` for `workouts`, `dailyMetrics` and `series`.
- Errors: `400` invalid JSON or invalid data, `401` not signed in, `403` cross-origin or no valid consent, `413` body too large, `500` server error.

A daily metric is a full-day snapshot: the server replaces the whole row for that date, so clients must send every known value of the day.

## Data model

- `workouts`: one summary row per workout (unique per user, source and source id). No GPS and no raw samples.
- `workout_series`: heart rate and pace every 30 s (up to 720 points) for one run.
- `daily_metrics`: one row per user and day (HRV, resting HR, sleep, VO2 max).
- `ingest_batch(payload)`: the one write path. A Postgres function (security invoker) that saves a whole `IngestRequest` and returns the counts. The web import and the future iOS sync both use it.
- All three tables have RLS (`(select auth.uid()) = user_id`) and explicit grants. Insert and update also need `has_consent()`, which now checks `consent_at` **and** `consent_version`. The version is a literal in SQL, so when you bump `CONSENT_VERSION` you must add a migration that replaces `has_consent()`. A test (`packages/db/test/consent-version.test.ts`) fails if the two differ.

## Prerequisites

- Node.js 22 (`.nvmrc`) and pnpm 10 (`corepack enable` picks the version from `package.json`)
- Docker (for the local Supabase stack)
- The Supabase CLI is a dev dependency of `packages/db`, so you don't need a global install.

## Run locally

```bash
pnpm install

# 1. Start Supabase locally (Postgres, Auth, REST, Mailpit). Applies the migrations.
pnpm --filter @gym-track/db start

# 2. Create the web env file with the local URL and publishable key
pnpm --silent --filter @gym-track/db env:web > apps/web/.env.local

# 3. Start the web app
pnpm dev            # http://localhost:3000
```

Sign up at http://localhost:3000/login. Local emails are not sent. Open **Mailpit** at http://127.0.0.1:54324 and click the magic link there. Open it in the same browser, because the PKCE code verifier is stored in a cookie.

Other useful commands:

| Command | What it does |
| --- | --- |
| `pnpm --filter @gym-track/db reset` | Recreates the local database from the migrations |
| `pnpm --filter @gym-track/db stop` | Stops the local stack |
| `pnpm --filter @gym-track/db exec supabase migration new <name>` | Creates a new migration file |
| `pnpm --filter @gym-track/db gen:types` | Regenerates `src/database.types.ts` from the local database |
| `pnpm --filter @gym-track/healthkit-mapper gen:synthetic-export <out.xml> [--mb 300]` | Writes a large synthetic Apple Health export (default 300 MB) |

Local Studio runs at http://127.0.0.1:54323.

**Test a large import by hand:** generate a file, for example `pnpm --filter @gym-track/healthkit-mapper gen:synthetic-export /tmp/big.xml --mb 300`, then sign in, open `/import` and choose it. The page should stay responsive, show progress and let you cancel. Measured result: a 300 MB synthetic export (about 1.28 million records) is parsed in about 12 s on Node 22, with about 240 MB peak RSS. The data is synthetic only.

## Environment variables

No secrets are committed. Each app or package has a `.env.example`. The import adds no new variables.

| Variable | Where | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | `apps/web`, Vercel | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `apps/web`, Vercel | Publishable key (`sb_publishable_...`). Safe in the browser because RLS protects the data |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` | `packages/db` integration tests | **Local stack only.** The tests refuse any host other than localhost |

The web app never uses the secret (service role) key. Later server-only jobs (account deletion, weekly plans) will get it as a server-side Vercel env var.

## Tests

```bash
pnpm lint
pnpm typecheck
pnpm test                 # unit tests in every package (Vitest)
```

**RLS integration tests** run against the local Supabase stack. They create synthetic users and prove that user A can't read or change user B's profile. They also cover consent, the sign-up defaults and the cascade delete.

```bash
pnpm --filter @gym-track/db start
eval "$(pnpm --silent --filter @gym-track/db env:local | sed 's/^/export /')"
pnpm test:integration
```

No real health data is used anywhere in tests.

## CI

GitHub Actions (`.github/workflows/ci.yml`) runs on every pull request:

1. **checks:** lint, type check, unit tests and a production build of the web app.
2. **database:** starts Supabase with the CLI, applies the migrations, fails if `database.types.ts` is out of date, and runs the RLS integration tests.
   It then builds and starts the web app and runs `apps/web/scripts/smoke-auth.mjs`. That script sends a real magic link, reads it from Mailpit, goes through `/auth/callback`, and checks the consent gate, the dashboard and a second sign-in. It also checks `/api/ingest`: a synthetic batch is inserted, sending it again changes nothing (idempotent), a cross-origin request gets 403, and the dashboard shows the imported run.

## Deploy

- **Web:** Vercel, with the project root set to `apps/web`. Every PR gets a preview deployment.
- **Database:** a hosted Supabase project. After `supabase link`, push the migrations with:
  ```bash
  pnpm --filter @gym-track/db exec supabase db push --remote --dry-run   # check first
  pnpm --filter @gym-track/db exec supabase db push --remote
  ```
  Supabase CLI v3 targets the **local** database by default, so `--remote` is required. If another project's local stack is running on the same ports, a command without `--remote` reads that project's database. Never run the `migration repair` / `db pull` it suggests in that case.

The magic link redirect uses the request origin, so preview deployments work once their URL pattern is in Supabase's redirect allow list.

# gym-track

An AI workout assistant for Apple Watch users. Version 1 covers **running and the gym**: it reads your training data, shows your progress and plans your week.

It is also an AI engineering portfolio project, so the repo puts weight on clear structure, tests and safety rules in code.

> **Status:** walking skeleton ([#1](https://github.com/vbenedito/gym-track/issues/1)). You can sign up with an email magic link, give consent for health data, and see an empty dashboard. Data import, metrics and the AI planner come in later tickets.

## Repository layout

```
apps/
  web/                 Next.js (App Router). UI + /api route handlers (the API for web and the future iOS app)
packages/
  contracts/           Shared Zod schemas and constants (profile, locale, timezone, consent version)
  db/                  Supabase config, SQL migrations, generated types, RLS tests
  engine/              Pure TypeScript training logic, no I/O (empty for now)
  agent/               LLM agent: tools, prompts, planner (empty for now)
  healthkit-mapper/    HealthKit / Apple Health XML -> ingest format (empty for now)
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

Local Studio runs at http://127.0.0.1:54323.

## Environment variables

No secrets are committed. Each app or package has a `.env.example`.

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
   It then builds and starts the web app and runs `apps/web/scripts/smoke-auth.mjs`. That script sends a real magic link, reads it from Mailpit, goes through `/auth/callback`, and checks the consent gate, the dashboard and a second sign-in.

## Deploy

- **Web:** Vercel, with the project root set to `apps/web`. Every PR gets a preview deployment.
- **Database:** a hosted Supabase project. After `supabase link`, push the migrations with:
  ```bash
  pnpm --filter @gym-track/db exec supabase db push --remote --dry-run   # check first
  pnpm --filter @gym-track/db exec supabase db push --remote
  ```
  Supabase CLI v3 targets the **local** database by default, so `--remote` is required. If another project's local stack is running on the same ports, a command without `--remote` reads that project's database. Never run the `migration repair` / `db pull` it suggests in that case.

The magic link redirect uses the request origin, so preview deployments work once their URL pattern is in Supabase's redirect allow list.

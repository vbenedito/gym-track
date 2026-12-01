-- #1 Walking skeleton: profiles table, consent and row-level security.
--
-- Rules for every user table in this project:
--   * user_id references auth.users with ON DELETE CASCADE (account deletion removes everything);
--   * RLS is enabled, and policies use (select auth.uid()) = user_id;
--   * Data API access is granted explicitly (new tables are not auto-exposed).

-- ---------------------------------------------------------------------------
-- Table
-- ---------------------------------------------------------------------------
create table public.profiles (
  user_id          uuid primary key references auth.users (id) on delete cascade,
  locale           text not null default 'en',
  timezone         text not null default 'UTC',
  consent_at       timestamptz,
  consent_version  text,
  created_at       timestamptz not null default now(),

  constraint profiles_locale_supported check (locale in ('en', 'pt-BR')),
  constraint profiles_timezone_length check (char_length(timezone) between 1 and 64),
  constraint profiles_consent_version_format check (consent_version ~ '^\d{4}-\d{2}-\d{2}$'),
  constraint profiles_consent_complete check ((consent_at is null) = (consent_version is null))
);

comment on table public.profiles is 'One row per user. Created by a trigger on auth.users.';
comment on column public.profiles.timezone is 'IANA time zone name, e.g. America/Sao_Paulo.';
comment on column public.profiles.consent_at is 'When the user gave health data consent (server time, set by trigger).';
comment on column public.profiles.consent_version is 'Version of the consent text the user agreed to (YYYY-MM-DD).';

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;

create policy "profiles_select_own"
  on public.profiles for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- No insert or delete policy: the signup trigger creates the row,
-- and deleting the auth user removes it (on delete cascade).

-- ---------------------------------------------------------------------------
-- Data API grants (explicit, column-level for updates)
-- ---------------------------------------------------------------------------
revoke all on table public.profiles from anon, authenticated;
grant select on table public.profiles to authenticated;
-- Users can change preferences and agree to (or withdraw) consent.
-- They can't write consent_at, user_id or created_at.
grant update (locale, timezone, consent_version) on table public.profiles to authenticated;
grant all on table public.profiles to service_role;

-- ---------------------------------------------------------------------------
-- Timezone validation (a CHECK constraint can't read pg_timezone_names)
-- ---------------------------------------------------------------------------
create function public.profiles_validate_timezone()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.timezone) then
    raise exception 'Unknown time zone: %', new.timezone using errcode = '22023';
  end if;
  return new;
end;
$$;

create trigger profiles_validate_timezone
  before insert or update of timezone on public.profiles
  for each row execute function public.profiles_validate_timezone();

-- ---------------------------------------------------------------------------
-- Consent: consent_at always comes from the server clock
-- ---------------------------------------------------------------------------
-- The client only sends consent_version. This trigger sets consent_at = now()
-- when the version changes, clears it when consent is withdrawn (version = null),
-- and otherwise keeps the stored value.
create function public.profiles_set_consent_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.consent_at := case when new.consent_version is null then null else now() end;
  elsif new.consent_version is distinct from old.consent_version then
    new.consent_at := case when new.consent_version is null then null else now() end;
  else
    new.consent_at := old.consent_at;
  end if;
  return new;
end;
$$;

create trigger profiles_set_consent_at
  before insert or update on public.profiles
  for each row execute function public.profiles_set_consent_at();

-- ---------------------------------------------------------------------------
-- has_consent(): reusable gate for future data tables
-- ---------------------------------------------------------------------------
-- Future ingest tables (workouts, daily_metrics, ...) add it to their insert policy:
--   with check ((select auth.uid()) = user_id and (select public.has_consent()))
-- The API checks the consent version too; this is the database-level backstop.
create function public.has_consent()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles
    where user_id = (select auth.uid())
      and consent_at is not null
  );
$$;

revoke all on function public.has_consent() from public, anon;
grant execute on function public.has_consent() to authenticated, service_role;

-- Trigger functions are not meant to be called through the API.
revoke all on function public.profiles_validate_timezone() from public, anon, authenticated;
revoke all on function public.profiles_set_consent_at() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Create a profile for every new auth user
-- ---------------------------------------------------------------------------
-- Lives in a private (not exposed) schema because it runs as SECURITY DEFINER.
-- Locale and timezone come from sign-up metadata. They are only preferences,
-- never used for authorization, and fall back to safe defaults when invalid,
-- so a bad value never blocks sign-up.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  requested_locale text := new.raw_user_meta_data ->> 'locale';
  requested_timezone text := new.raw_user_meta_data ->> 'timezone';
begin
  insert into public.profiles (user_id, locale, timezone)
  values (
    new.id,
    case when requested_locale in ('en', 'pt-BR') then requested_locale else 'en' end,
    case
      when requested_timezone is not null
       and char_length(requested_timezone) <= 64
       and exists (select 1 from pg_catalog.pg_timezone_names where name = requested_timezone)
      then requested_timezone
      else 'UTC'
    end
  );
  return new;
end;
$$;

revoke all on function private.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

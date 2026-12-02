-- #2 Health data ingest: workouts, run series, daily metrics and the ingest_batch() function.
--
-- The web XML import (#2) and the iOS HealthKit sync (#20) send the same payload
-- (see packages/contracts/src/ingest.ts), so there is one write path: public.ingest_batch().
--
-- Same rules as every user table:
--   * user_id references auth.users with ON DELETE CASCADE;
--   * RLS is enabled, and policies use (select auth.uid()) = user_id;
--   * insert and update also need public.has_consent() (the database-level backstop for consent);
--   * Data API access is granted explicitly (new tables are not auto-exposed).
-- There is no delete policy: deleting the account (#23) removes everything through the cascade.
--
-- The CHECK constraints mirror the ranges in the contract, so bad data is rejected
-- even if a client skips the API validation. This matters because users can insert and
-- update rows directly (not only through ingest_batch()): RLS + CHECKs are the limit there.

-- ---------------------------------------------------------------------------
-- Consent gate: the version must match the API (CONSENT_VERSION in packages/contracts/src/consent.ts)
-- ---------------------------------------------------------------------------
-- The API requires consent_at AND the current consent_version. Until now the database only checked
-- consent_at, so a user with an old version could still write directly. Same rule here.
-- The version is a literal on purpose: no extra function or schema is exposed to the Data API.
-- When CONSENT_VERSION changes, a new migration must replace this function with the new literal.
-- (packages/db/test/consent-version.test.ts fails when the two differ.)
create or replace function public.has_consent()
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
      and consent_version = '2026-12-01'
  );
$$;

-- ---------------------------------------------------------------------------
-- is_valid_run_series(): shape check for workout_series.points
-- ---------------------------------------------------------------------------
-- Mirrors runSeriesPointSchema / ingestRunSeriesSchema in the contract:
--   1 to 720 points; each point is [seconds, heart rate, pace];
--   seconds: integer 0..604800, strictly increasing; heart rate: null or integer 20..250;
--   pace: null or integer 60..3600 (seconds per km).
-- It is used by a CHECK constraint, which runs for direct table writes too.
-- Execute must stay granted to the roles that write the table: Postgres checks the privilege
-- when the CHECK runs (tested: revoking it from authenticated breaks inserts). It is a pure
-- function of its argument, so exposing it through the API leaks nothing.
create function public.is_valid_run_series(points jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  n integer;
  point jsonb;
  t numeric;
  v numeric;
  prev numeric := -1;
begin
  if points is null or jsonb_typeof(points) <> 'array' then
    return false;
  end if;

  n := jsonb_array_length(points);
  if n < 1 or n > 720 then
    return false;
  end if;

  for i in 0 .. n - 1 loop
    point := points -> i;
    if jsonb_typeof(point) <> 'array' or jsonb_array_length(point) <> 3 then
      return false;
    end if;

    -- Seconds since start: integer, 0..604800, strictly increasing.
    if jsonb_typeof(point -> 0) <> 'number' then
      return false;
    end if;
    t := (point ->> 0)::numeric;
    if t <> trunc(t) or t < 0 or t > 604800 or t <= prev then
      return false;
    end if;
    prev := t;

    -- Heart rate: null or integer 20..250.
    if jsonb_typeof(point -> 1) <> 'null' then
      if jsonb_typeof(point -> 1) <> 'number' then
        return false;
      end if;
      v := (point ->> 1)::numeric;
      if v <> trunc(v) or v < 20 or v > 250 then
        return false;
      end if;
    end if;

    -- Pace: null or integer 60..3600.
    if jsonb_typeof(point -> 2) <> 'null' then
      if jsonb_typeof(point -> 2) <> 'number' then
        return false;
      end if;
      v := (point ->> 2)::numeric;
      if v <> trunc(v) or v < 60 or v > 3600 then
        return false;
      end if;
    end if;
  end loop;

  return true;
end;
$$;

revoke all on function public.is_valid_run_series(jsonb) from public, anon;
grant execute on function public.is_valid_run_series(jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- workouts
-- ---------------------------------------------------------------------------
create table public.workouts (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  source       text not null,
  source_id    text not null,
  kind         text not null,
  activity_type text not null,
  start_at     timestamptz not null,
  end_at       timestamptz not null,
  duration_s   integer not null,
  distance_m   double precision,
  energy_kcal  double precision,
  avg_hr       smallint,
  max_hr       smallint,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),

  -- The same record from the same source is stored once. This makes re-imports idempotent.
  constraint workouts_source_unique unique (user_id, source, source_id),
  -- Lets workout_series point at (id, user_id), so a series can never belong to another user's workout.
  constraint workouts_id_user_unique unique (id, user_id),

  constraint workouts_source_valid check (source in ('xml', 'healthkit')),
  constraint workouts_source_id_format check (
    char_length(source_id) between 1 and 128 and source_id ~ '^[A-Za-z0-9:_-]+$'
  ),
  constraint workouts_kind_valid check (kind in ('run', 'gym', 'other')),
  constraint workouts_activity_type_length check (char_length(activity_type) between 1 and 100),
  constraint workouts_end_after_start check (end_at >= start_at),
  constraint workouts_duration_range check (duration_s between 1 and 604800),
  constraint workouts_distance_range check (distance_m between 0 and 1000000),
  constraint workouts_energy_range check (energy_kcal between 0 and 50000),
  constraint workouts_avg_hr_range check (avg_hr between 20 and 250),
  constraint workouts_max_hr_range check (max_hr between 20 and 250)
);

comment on table public.workouts is 'One row per workout summary (no raw samples, no GPS). Written by ingest_batch().';
comment on column public.workouts.source is 'Where the record came from: xml (Apple Health export) or healthkit (iOS app).';
comment on column public.workouts.source_id is 'Stable id of the record in its source (HealthKit UUID, or a hash for XML records).';
comment on column public.workouts.kind is 'Our own grouping: run, gym or other.';
comment on column public.workouts.activity_type is 'HealthKit activity type, e.g. HKWorkoutActivityTypeRunning.';
comment on column public.workouts.duration_s is 'Duration in seconds.';
comment on column public.workouts.distance_m is 'Distance in meters, null when the workout has none.';
comment on column public.workouts.energy_kcal is 'Active energy in kilocalories, null when unknown.';

-- The dashboard lists the latest workouts of one user.
create index workouts_user_start_idx on public.workouts (user_id, start_at desc);

-- ---------------------------------------------------------------------------
-- workout_series (one downsampled series per run)
-- ---------------------------------------------------------------------------
create table public.workout_series (
  workout_id  uuid primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  points      jsonb not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  constraint workout_series_workout_fk
    foreign key (workout_id, user_id) references public.workouts (id, user_id) on delete cascade,
  -- Shape, ranges and order of the points (see is_valid_run_series), and a size limit as a second guard.
  constraint workout_series_points_valid check (public.is_valid_run_series(points)),
  constraint workout_series_points_size check (pg_column_size(points) <= 65536)
);

comment on table public.workout_series is 'Downsampled heart rate and pace of a run. Deleted with its workout.';
comment on column public.workout_series.points is
  'JSON array of [seconds since start, heart rate in bpm or null, pace in seconds per km or null]. 1 to 720 points.';

-- Deleting an auth user checks this foreign key, so it needs an index.
create index workout_series_user_idx on public.workout_series (user_id);

-- ---------------------------------------------------------------------------
-- daily_metrics
-- ---------------------------------------------------------------------------
create table public.daily_metrics (
  user_id     uuid not null references auth.users (id) on delete cascade,
  date        date not null,
  hrv_ms      double precision,
  resting_hr  smallint,
  sleep_min   smallint,
  vo2max      double precision,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  primary key (user_id, date),
  constraint daily_metrics_hrv_range check (hrv_ms between 1 and 500),
  constraint daily_metrics_resting_hr_range check (resting_hr between 20 and 250),
  constraint daily_metrics_sleep_range check (sleep_min between 0 and 1440),
  constraint daily_metrics_vo2max_range check (vo2max between 10 and 100),
  constraint daily_metrics_has_value check (
    hrv_ms is not null or resting_hr is not null or sleep_min is not null or vo2max is not null
  )
);

comment on table public.daily_metrics is 'One row per user and calendar day. Written by ingest_batch().';
comment on column public.daily_metrics.date is 'Calendar date in the user''s local time.';
comment on column public.daily_metrics.hrv_ms is 'Mean heart rate variability (SDNN) of the day, in ms.';
comment on column public.daily_metrics.resting_hr is 'Resting heart rate of the day, in bpm.';
comment on column public.daily_metrics.sleep_min is 'Minutes asleep in the night that ended on this date.';
comment on column public.daily_metrics.vo2max is 'VO2 max estimate, in mL/(kg·min).';

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
alter table public.workouts enable row level security;
alter table public.workout_series enable row level security;
alter table public.daily_metrics enable row level security;

create policy "workouts_select_own"
  on public.workouts for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "workouts_insert_own"
  on public.workouts for insert
  to authenticated
  with check ((select auth.uid()) = user_id and (select public.has_consent()));

create policy "workouts_update_own"
  on public.workouts for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id and (select public.has_consent()));

create policy "workout_series_select_own"
  on public.workout_series for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "workout_series_insert_own"
  on public.workout_series for insert
  to authenticated
  with check ((select auth.uid()) = user_id and (select public.has_consent()));

create policy "workout_series_update_own"
  on public.workout_series for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id and (select public.has_consent()));

create policy "daily_metrics_select_own"
  on public.daily_metrics for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "daily_metrics_insert_own"
  on public.daily_metrics for insert
  to authenticated
  with check ((select auth.uid()) = user_id and (select public.has_consent()));

create policy "daily_metrics_update_own"
  on public.daily_metrics for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id and (select public.has_consent()));

-- No delete policies: account deletion (#23) removes the rows through on delete cascade.

-- ---------------------------------------------------------------------------
-- Data API grants (explicit, column-level for updates)
-- ---------------------------------------------------------------------------
revoke all on table public.workouts from anon, authenticated;
revoke all on table public.workout_series from anon, authenticated;
revoke all on table public.daily_metrics from anon, authenticated;

grant select, insert on table public.workouts to authenticated;
grant select, insert on table public.workout_series to authenticated;
grant select, insert on table public.daily_metrics to authenticated;

-- Users can't change id, user_id, source, source_id or created_at.
grant update (kind, activity_type, start_at, end_at, duration_s, distance_m, energy_kcal, avg_hr, max_hr, updated_at)
  on table public.workouts to authenticated;
grant update (points, updated_at) on table public.workout_series to authenticated;
grant update (hrv_ms, resting_hr, sleep_min, vo2max, updated_at) on table public.daily_metrics to authenticated;

grant all on table public.workouts to service_role;
grant all on table public.workout_series to service_role;
grant all on table public.daily_metrics to service_role;

-- ---------------------------------------------------------------------------
-- ingest_batch(): the one write path for health data
-- ---------------------------------------------------------------------------
-- Takes the IngestRequest payload (camelCase keys, already validated by the API) and
-- returns the IngestResponse counts. SECURITY INVOKER: the caller's RLS policies still
-- apply, so consent and ownership are enforced by the database, not by this function.
--
--   * user_id always comes from auth.uid(), never from the payload.
--   * Each kind is one INSERT ... ON CONFLICT DO UPDATE statement (no row-by-row loop).
--   * The update only runs (and updated_at only changes) when a value really changed.
--   * inserted / updated are told apart with xmax = 0 (true only for a freshly inserted row).
--   * skipped = items in the payload - inserted - updated (unchanged items, or series without a stored run).
--   * Everything runs in one transaction: if one row breaks a constraint, nothing is saved.
create function public.ingest_batch(payload jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_workouts jsonb;
  v_metrics jsonb;
  v_series jsonb;
  v_w_in bigint; v_w_ins bigint; v_w_upd bigint;
  v_m_in bigint; v_m_ins bigint; v_m_upd bigint;
  v_s_in bigint; v_s_ins bigint; v_s_upd bigint;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if payload is null or jsonb_typeof(payload) <> 'object' then
    raise exception 'payload must be a JSON object' using errcode = '22023';
  end if;

  v_workouts := coalesce(payload -> 'workouts', '[]'::jsonb);
  v_metrics  := coalesce(payload -> 'dailyMetrics', '[]'::jsonb);
  v_series   := coalesce(payload -> 'series', '[]'::jsonb);

  if jsonb_typeof(v_workouts) <> 'array' or jsonb_typeof(v_metrics) <> 'array' or jsonb_typeof(v_series) <> 'array' then
    raise exception 'workouts, dailyMetrics and series must be arrays' using errcode = '22023';
  end if;

  -- Same cap as the contract (INGEST_MAX_ITEMS). It only limits calls to this function:
  -- direct table writes are limited by the RLS policies and CHECK constraints instead.
  if jsonb_array_length(v_workouts) + jsonb_array_length(v_metrics) + jsonb_array_length(v_series) > 500 then
    raise exception 'Too many items in one batch (max 500)' using errcode = '54000';
  end if;

  -- Workouts
  with input as (
    select *
    from jsonb_to_recordset(v_workouts) as w(
      source text, "sourceId" text, kind text, "activityType" text,
      "startAt" timestamptz, "endAt" timestamptz, "durationS" integer,
      "distanceM" double precision, "energyKcal" double precision,
      "avgHr" smallint, "maxHr" smallint
    )
  ),
  upserted as (
    insert into public.workouts as t (
      user_id, source, source_id, kind, activity_type, start_at, end_at,
      duration_s, distance_m, energy_kcal, avg_hr, max_hr
    )
    select
      v_uid, i.source, i."sourceId", i.kind, i."activityType", i."startAt", i."endAt",
      i."durationS", i."distanceM", i."energyKcal", i."avgHr", i."maxHr"
    from input i
    on conflict (user_id, source, source_id) do update
      set kind = excluded.kind,
          activity_type = excluded.activity_type,
          start_at = excluded.start_at,
          end_at = excluded.end_at,
          duration_s = excluded.duration_s,
          distance_m = excluded.distance_m,
          energy_kcal = excluded.energy_kcal,
          avg_hr = excluded.avg_hr,
          max_hr = excluded.max_hr,
          updated_at = now()
      where (t.kind, t.activity_type, t.start_at, t.end_at, t.duration_s, t.distance_m, t.energy_kcal, t.avg_hr, t.max_hr)
        is distinct from
        (excluded.kind, excluded.activity_type, excluded.start_at, excluded.end_at, excluded.duration_s,
         excluded.distance_m, excluded.energy_kcal, excluded.avg_hr, excluded.max_hr)
    returning (xmax = 0) as is_insert
  )
  select
    (select count(*) from input),
    count(*) filter (where is_insert),
    count(*) filter (where not is_insert)
  into v_w_in, v_w_ins, v_w_upd
  from upserted;

  -- Daily metrics
  with input as (
    select *
    from jsonb_to_recordset(v_metrics) as m(
      date date, "hrvMs" double precision, "restingHr" smallint, "sleepMin" smallint, vo2max double precision
    )
  ),
  upserted as (
    insert into public.daily_metrics as t (user_id, date, hrv_ms, resting_hr, sleep_min, vo2max)
    select v_uid, i.date, i."hrvMs", i."restingHr", i."sleepMin", i.vo2max
    from input i
    on conflict (user_id, date) do update
      set hrv_ms = excluded.hrv_ms,
          resting_hr = excluded.resting_hr,
          sleep_min = excluded.sleep_min,
          vo2max = excluded.vo2max,
          updated_at = now()
      where (t.hrv_ms, t.resting_hr, t.sleep_min, t.vo2max)
        is distinct from
        (excluded.hrv_ms, excluded.resting_hr, excluded.sleep_min, excluded.vo2max)
    returning (xmax = 0) as is_insert
  )
  select
    (select count(*) from input),
    count(*) filter (where is_insert),
    count(*) filter (where not is_insert)
  into v_m_in, v_m_ins, v_m_upd
  from upserted;

  -- Run series. Runs only: the workout is found by (user, source, source id), and it must
  -- have kind 'run' (it can be one stored earlier or one from this same payload).
  -- A series without a stored run is skipped.
  with input as (
    select *
    from jsonb_to_recordset(v_series) as s(source text, "workoutSourceId" text, points jsonb)
  ),
  resolved as (
    select w.id as workout_id, i.points
    from input i
    join public.workouts w
      on w.user_id = v_uid
     and w.source = i.source
     and w.source_id = i."workoutSourceId"
     and w.kind = 'run'
  ),
  upserted as (
    insert into public.workout_series as t (workout_id, user_id, points)
    select r.workout_id, v_uid, r.points
    from resolved r
    on conflict (workout_id) do update
      set points = excluded.points,
          updated_at = now()
      where t.points is distinct from excluded.points
    returning (xmax = 0) as is_insert
  )
  select
    (select count(*) from input),
    count(*) filter (where is_insert),
    count(*) filter (where not is_insert)
  into v_s_in, v_s_ins, v_s_upd
  from upserted;

  return jsonb_build_object(
    'workouts', jsonb_build_object('inserted', v_w_ins, 'updated', v_w_upd, 'skipped', v_w_in - v_w_ins - v_w_upd),
    'dailyMetrics', jsonb_build_object('inserted', v_m_ins, 'updated', v_m_upd, 'skipped', v_m_in - v_m_ins - v_m_upd),
    'series', jsonb_build_object('inserted', v_s_ins, 'updated', v_s_upd, 'skipped', v_s_in - v_s_ins - v_s_upd)
  );
end;
$$;

comment on function public.ingest_batch(jsonb) is
  'Saves an ingest payload (workouts, daily metrics, run series) for the signed-in user. Returns counts per kind.';

revoke all on function public.ingest_batch(jsonb) from public, anon;
grant execute on function public.ingest_batch(jsonb) to authenticated, service_role;

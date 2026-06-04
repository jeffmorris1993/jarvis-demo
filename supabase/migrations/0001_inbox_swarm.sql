-- ============================================================
-- JARVIS Control Room — Inbox Agent schema
-- jobs / telemetry / artifacts + indexes + RLS + realtime
-- Run in the Supabase SQL editor (or `supabase db push`).
-- ============================================================

create extension if not exists "pgcrypto";

-- ---------- jobs ----------
create table if not exists public.jobs (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   text not null default 'demo',
  macro_agent text not null default 'inbox',
  transcript  text,
  intent      text,
  status      text not null default 'queued'
              check (status in ('queued','running','done','failed')),
  created_at  timestamptz not null default now()
);

-- ---------- telemetry ----------
create table if not exists public.telemetry (
  id      uuid primary key default gen_random_uuid(),
  job_id  uuid not null references public.jobs(id) on delete cascade,
  ts      timestamptz not null default now(),
  step    text not null,            -- internal agent: router/classify/prioritize/...
  message text not null,
  data    jsonb
);

-- ---------- artifacts ----------
create table if not exists public.artifacts (
  id         uuid primary key default gen_random_uuid(),
  job_id     uuid not null references public.jobs(id) on delete cascade,
  type       text not null,         -- top_emails | draft_reply | spoken_summary
  content    jsonb,
  created_at timestamptz not null default now()
);

-- ---------- indexes ----------
create index if not exists telemetry_job_ts_idx on public.telemetry (job_id, ts);
create index if not exists artifacts_job_idx     on public.artifacts (job_id);

-- ============================================================
-- RLS — simplest safe option for a single-tenant demo:
--   * Enable RLS on every table (so the anon key can't run wild).
--   * Grant the anon/authenticated roles READ-ONLY access.
--   * All WRITES go through the service-role key (server routes +
--     n8n), which BYPASSES RLS entirely — so we never expose a
--     write path to the browser.
-- This lets the browser subscribe to Realtime + hydrate state,
-- while keeping inserts/updates server-side only.
-- ============================================================
alter table public.jobs      enable row level security;
alter table public.telemetry enable row level security;
alter table public.artifacts enable row level security;

drop policy if exists "demo read jobs"      on public.jobs;
drop policy if exists "demo read telemetry" on public.telemetry;
drop policy if exists "demo read artifacts" on public.artifacts;

create policy "demo read jobs"      on public.jobs
  for select to anon, authenticated using (true);
create policy "demo read telemetry" on public.telemetry
  for select to anon, authenticated using (true);
create policy "demo read artifacts" on public.artifacts
  for select to anon, authenticated using (true);

-- ============================================================
-- Realtime — publish the three tables so the browser client can
-- stream INSERT (telemetry/artifacts) and UPDATE (jobs.status).
-- ============================================================
alter publication supabase_realtime add table public.jobs;
alter publication supabase_realtime add table public.telemetry;
alter publication supabase_realtime add table public.artifacts;

-- UPDATE events need the full row image for jobs.status changes.
alter table public.jobs replica identity full;

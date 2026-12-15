-- CodeDuet step 9K: reliability (the health and analytics dashboard's history).
-- Run this once in Supabase → SQL Editor, after 012_platform.sql. Safe to run again.
--
-- Only the server (service-role key) reaches these tables; browsers get nothing (RLS on, no
-- policies, no grants to anon or authenticated). The server keeps 30 days and deletes older rows.

-- One row a minute from the API: what was happening on the server.
create table if not exists public.health_samples (
  id               bigint generated always as identity primary key,
  taken_at         timestamptz not null default now(),
  sockets          int not null check (sockets >= 0),
  live_sessions    int not null check (live_sessions >= 0),
  calls            int not null check (calls >= 0),
  latency_p50_ms   int check (latency_p50_ms is null or latency_p50_ms >= 0),
  latency_p95_ms   int check (latency_p95_ms is null or latency_p95_ms >= 0),
  api_requests     int not null default 0 check (api_requests >= 0),
  api_errors       int not null default 0 check (api_errors >= 0),
  rate_limited     int not null default 0 check (rate_limited >= 0)
);
create index if not exists health_samples_time_idx on public.health_samples (taken_at desc);

-- What each person's browser measured about their call, every 30 seconds while in one.
create table if not exists public.call_quality (
  id             bigint generated always as identity primary key,
  session_id     uuid not null references public.sessions (id) on delete cascade,
  user_id        uuid not null references public.profiles (id) on delete cascade,
  taken_at       timestamptz not null default now(),
  rtt_ms         int check (rtt_ms is null or rtt_ms between 0 and 60000),
  loss_pct       numeric(5, 2) check (loss_pct is null or loss_pct between 0 and 100),
  jitter_ms      int check (jitter_ms is null or jitter_ms between 0 and 60000),
  out_kbps       int check (out_kbps is null or out_kbps >= 0),
  in_kbps        int check (in_kbps is null or in_kbps >= 0),
  video_sending  boolean not null default true,
  voice_only     boolean not null default false -- the automatic weak-connection fallback was on
);
create index if not exists call_quality_time_idx on public.call_quality (taken_at desc);
create index if not exists call_quality_session_idx on public.call_quality (session_id, taken_at);

-- ── Access ──────────────────────────────────────────────────────────────────
grant select, insert, delete on public.health_samples, public.call_quality to service_role;
alter table public.health_samples enable row level security;
alter table public.call_quality enable row level security;

-- CodeDuet step 8: session replay and AI recap.
-- Run this once in Supabase → SQL Editor, after 002_editor.sql. Safe to run again.

-- ── code_frames: the code over time, for the replay ─────────────────────────
-- One row each time the editor saves a change (a few seconds apart while people type; unchanged
-- saves are skipped), at most 3000 per session. Deleted with the session.
create table if not exists public.code_frames (
  id          bigint generated always as identity primary key,
  session_id  uuid not null references public.sessions (id) on delete cascade,
  language    text not null check (language in ('javascript', 'python')),
  content     text not null check (char_length(content) <= 200000),
  created_at  timestamptz not null default now()
);
create index if not exists code_frames_session_time on public.code_frames (session_id, created_at, id);

-- ── session_recaps: the AI recap of a finished session ──────────────────────
-- content: { summary, topics[], accomplished[], struggles[], nextSteps[], codeFeedback[] }.
-- generations counts how many times it was written (the mentor may have it rewritten, up to 3).
create table if not exists public.session_recaps (
  session_id    uuid primary key references public.sessions (id) on delete cascade,
  content       jsonb not null,
  model         text not null check (char_length(model) <= 100),
  generated_by  uuid references public.profiles (id) on delete set null,
  generations   integer not null default 1 check (generations between 1 and 10),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- ── Access ──────────────────────────────────────────────────────────────────
-- Only the server touches these tables; browsers get nothing (RLS on, no policies).
grant select, insert, update, delete on public.code_frames to service_role;
grant select, insert, update, delete on public.session_recaps to service_role;
alter table public.code_frames enable row level security;
alter table public.session_recaps enable row level security;

-- CodeDuet step 9E: AI help (hints, explanations, Big-O), practice problems, captions transcript.
-- Run this once in Supabase → SQL Editor, after 007_workspace.sql. Safe to run again.

-- ── session_ai_notes: every answer the AI gave during a session ─────────────
-- kind: 'hint' (a nudge for the student, only while the mentor has hints on), 'explain' (what a
-- piece of code does) or 'complexity' (a Big-O estimate). Both people see all of them in the AI
-- panel. The rows also count how much AI a session has used (a cap per session).
create table if not exists public.session_ai_notes (
  id            uuid primary key default gen_random_uuid(),
  session_id    uuid not null references public.sessions (id) on delete cascade,
  requested_by  uuid references public.profiles (id) on delete set null,
  kind          text not null check (kind in ('hint', 'explain', 'complexity')),
  file_name     text not null default '' check (char_length(file_name) <= 200),
  question      text not null default '' check (char_length(question) <= 500),
  code          text not null default '' check (char_length(code) <= 20000),
  answer        jsonb not null,
  model         text not null default '' check (char_length(model) <= 80),
  created_at    timestamptz not null default now()
);
create index if not exists session_ai_notes_session on public.session_ai_notes (session_id, created_at);

-- ── session_practice: practice problems written after the session ──────────
-- One row per session, like session_recaps; the mentor may have them rewritten a few times.
create table if not exists public.session_practice (
  session_id    uuid primary key references public.sessions (id) on delete cascade,
  problems      jsonb not null,
  model         text not null default '' check (char_length(model) <= 80),
  generated_by  uuid references public.profiles (id) on delete set null,
  generations   integer not null default 1 check (generations between 1 and 10),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- ── session_transcript: what was said, from live captions ──────────────────
-- Each person's own browser turns their own speech into text (Web Speech API) while they have
-- captions on; finished lines are kept here and shown in the replay and to the AI recap.
create table if not exists public.session_transcript (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references public.sessions (id) on delete cascade,
  speaker_id  uuid references public.profiles (id) on delete set null,
  text        text not null check (char_length(text) between 1 and 500),
  at          timestamptz not null default now()
);
create index if not exists session_transcript_session on public.session_transcript (session_id, at);

-- ── Access ──────────────────────────────────────────────────────────────────
-- Only the server touches these tables; browsers get nothing (RLS on, no policies).
grant select, insert, update, delete on public.session_ai_notes to service_role;
grant select, insert, update, delete on public.session_practice to service_role;
grant select, insert, update, delete on public.session_transcript to service_role;
alter table public.session_ai_notes enable row level security;
alter table public.session_practice enable row level security;
alter table public.session_transcript enable row level security;

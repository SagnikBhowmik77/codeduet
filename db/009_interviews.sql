-- CodeDuet step 9G: mock interview mode (question bank, hidden problem, timer, rubric, report).
-- Run this once in Supabase → SQL Editor, after 008_ai_captions.sql. Safe to run again.

-- ── interview_questions: each mentor's own question bank ────────────────────
-- Tagged by topic (free text, e.g. 'arrays', 'graphs') and difficulty. The interviewer notes are
-- for the mentor only (what a good answer looks like, follow-up questions); students never see them.
create table if not exists public.interview_questions (
  id                 uuid primary key default gen_random_uuid(),
  owner_id           uuid not null references public.profiles (id) on delete cascade,
  title              text not null check (char_length(title) between 1 and 120),
  prompt             text not null check (char_length(prompt) between 1 and 8000),
  difficulty         text not null check (difficulty in ('easy', 'medium', 'hard')),
  topics             text[] not null default '{}' check (cardinality(topics) <= 8),
  starter_javascript text not null default '' check (char_length(starter_javascript) <= 4000),
  starter_python     text not null default '' check (char_length(starter_python) <= 4000),
  interviewer_notes  text not null default '' check (char_length(interviewer_notes) <= 4000),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists interview_questions_owner on public.interview_questions (owner_id, updated_at desc);

-- ── session_interviews: the interview run in one session ───────────────────
-- One row per session. The question is copied in when the mentor picks it (so editing or deleting
-- it in the bank later does not change a finished interview), and stays hidden from the student
-- until revealed_at; revealing starts the timer (minutes). The rubric is four scores from 1 to 5
-- with a note each, plus an overall recommendation and written feedback; the report shows them.
create table if not exists public.session_interviews (
  session_id        uuid primary key references public.sessions (id) on delete cascade,
  question_id       uuid references public.interview_questions (id) on delete set null,
  title             text not null check (char_length(title) between 1 and 120),
  prompt            text not null check (char_length(prompt) between 1 and 8000),
  difficulty        text not null check (difficulty in ('easy', 'medium', 'hard')),
  topics            text[] not null default '{}' check (cardinality(topics) <= 8),
  interviewer_notes text not null default '' check (char_length(interviewer_notes) <= 4000),
  minutes           integer not null default 45 check (minutes between 5 and 180),
  revealed_at       timestamptz,
  finished_at       timestamptz,
  scores            jsonb,
  recommendation    text check (recommendation in ('strong_yes', 'yes', 'lean_yes', 'lean_no', 'no')),
  feedback          text not null default '' check (char_length(feedback) <= 6000),
  scored_by         uuid references public.profiles (id) on delete set null,
  scored_at         timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists session_interviews_question on public.session_interviews (question_id);

-- ── Access ──────────────────────────────────────────────────────────────────
-- Only the server touches these tables; browsers get nothing (RLS on, no policies). That is what
-- keeps the problem hidden from the student until the mentor reveals it.
grant select, insert, update, delete on public.interview_questions to service_role;
grant select, insert, update, delete on public.session_interviews to service_role;
alter table public.interview_questions enable row level security;
alter table public.session_interviews enable row level security;

-- CodeDuet step 9H: learning and progress (skills, snippets, resource board, badges, calendar feed).
-- Run this once in Supabase → SQL Editor, after 009_interviews.sql. Safe to run again.
--
-- Not stored here because it is worked out from what is already kept: the streak heatmap (from
-- sessions), topics (from recaps, interviews and practice problems), the session calendar and the
-- Markdown / PDF export of a session.

-- ── skill_ratings: a mentor's rating of a student's skill, over time ───────
-- Every rating is kept (never updated), so the progress page can draw each skill's history.
-- A mentor can rate only a student they have had a session with (checked by the server).
create table if not exists public.skill_ratings (
  id          uuid primary key default gen_random_uuid(),
  student_id  uuid not null references public.profiles (id) on delete cascade,
  mentor_id   uuid not null references public.profiles (id) on delete cascade,
  session_id  uuid references public.sessions (id) on delete set null,
  skill       text not null check (char_length(skill) between 1 and 40),
  level       integer not null check (level between 1 and 5),
  note        text not null default '' check (char_length(note) <= 500),
  created_at  timestamptz not null default now()
);
create index if not exists skill_ratings_student on public.skill_ratings (student_id, skill, created_at);

-- ── snippets: each person's own code snippet library ───────────────────────
-- Searchable by title, description, tags and code (the search column is filled by Postgres).
-- A generated column may only use immutable functions, and array_to_string is not marked so;
-- this wrapper is (joining an array of text with a space always gives the same result).
create or replace function public.codeduet_tags_text(tags text[])
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$ select coalesce(pg_catalog.array_to_string(tags, ' '), '') $$;

create table if not exists public.snippets (
  id                 uuid primary key default gen_random_uuid(),
  owner_id           uuid not null references public.profiles (id) on delete cascade,
  title              text not null check (char_length(title) between 1 and 120),
  description        text not null default '' check (char_length(description) <= 1000),
  language           text not null default 'javascript' check (char_length(language) between 1 and 20),
  code               text not null check (char_length(code) between 1 and 20000),
  tags               text[] not null default '{}' check (cardinality(tags) <= 10),
  source_session_id  uuid references public.sessions (id) on delete set null,
  search             tsvector generated always as (
                       setweight(to_tsvector('simple', coalesce(title, '')), 'A') ||
                       setweight(to_tsvector('simple', public.codeduet_tags_text(tags)), 'A') ||
                       setweight(to_tsvector('simple', coalesce(description, '')), 'B') ||
                       setweight(to_tsvector('simple', coalesce(code, '')), 'C')
                     ) stored,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists snippets_owner on public.snippets (owner_id, updated_at desc);
create index if not exists snippets_search on public.snippets using gin (search);

-- ── student_resources: a mentor's resource board for one student ───────────
-- Links (articles, videos, problems, docs) the mentor pins for the student; the student ticks
-- them off. Only that mentor and that student see the board.
create table if not exists public.student_resources (
  id          uuid primary key default gen_random_uuid(),
  mentor_id   uuid not null references public.profiles (id) on delete cascade,
  student_id  uuid not null references public.profiles (id) on delete cascade,
  title       text not null check (char_length(title) between 1 and 160),
  url         text not null check (char_length(url) between 8 and 2000 and url ~* '^https?://'),
  kind        text not null default 'other' check (kind in ('article', 'video', 'course', 'problem', 'docs', 'other')),
  note        text not null default '' check (char_length(note) <= 1000),
  done        boolean not null default false,
  done_at     timestamptz,
  position    integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists student_resources_pair on public.student_resources (mentor_id, student_id, position);
create index if not exists student_resources_student on public.student_resources (student_id);

-- ── badges: when each person earned each badge ─────────────────────────────
-- The badges and their rules live in the server code (server/src/progress.ts); a row is written
-- the first time someone meets a rule, so the earned date stays put.
create table if not exists public.badges (
  user_id     uuid not null references public.profiles (id) on delete cascade,
  badge       text not null check (char_length(badge) between 1 and 40),
  earned_at   timestamptz not null default now(),
  session_id  uuid references public.sessions (id) on delete set null,
  primary key (user_id, badge)
);

-- ── calendar_feeds: a private calendar address per person ──────────────────
-- Calendar apps (Google Calendar, Outlook, Apple) subscribe to a plain URL and cannot sign in, so
-- each person gets a long random token for their own .ics feed. Making a new one turns the old
-- address off.
create table if not exists public.calendar_feeds (
  user_id     uuid primary key references public.profiles (id) on delete cascade,
  token       text not null unique check (char_length(token) between 32 and 128),
  created_at  timestamptz not null default now()
);

-- ── Access ──────────────────────────────────────────────────────────────────
-- Only the server touches these tables; browsers get nothing (RLS on, no policies).
grant select, insert, update, delete on public.skill_ratings to service_role;
grant select, insert, update, delete on public.snippets to service_role;
grant select, insert, update, delete on public.student_resources to service_role;
grant select, insert, update, delete on public.badges to service_role;
grant select, insert, update, delete on public.calendar_feeds to service_role;
alter table public.skill_ratings enable row level security;
alter table public.snippets enable row level security;
alter table public.student_resources enable row level security;
alter table public.badges enable row level security;
alter table public.calendar_feeds enable row level security;

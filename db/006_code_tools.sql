-- CodeDuet step 9C: code tools (test cases, review comments on the code).
-- Run this once in Supabase → SQL Editor, after 005_before_session.sql. Safe to run again.

-- ── session_test_cases: inputs and the output they should give ─────────────
-- Both people write them before or during the session; "Run all" runs the code in the browser
-- once per case (the input goes to stdin) and compares what it prints with "expected".
create table if not exists public.session_test_cases (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references public.sessions (id) on delete cascade,
  name        text not null default '' check (char_length(name) <= 80),
  input       text not null default '' check (char_length(input) <= 10000),
  expected    text not null default '' check (char_length(expected) <= 10000),
  position    integer not null default 0,
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists session_test_cases_session on public.session_test_cases (session_id, position, created_at);

-- ── session_code_comments: review threads on lines of the shared code ──────
-- The mentor starts a thread on a line; both people reply (parent_id = the thread's first comment).
-- anchor is a Yjs relative position (base64), so the thread follows its line while the code
-- above it changes; line and quote are what the line was when the thread started.
create table if not exists public.session_code_comments (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references public.sessions (id) on delete cascade,
  parent_id   uuid references public.session_code_comments (id) on delete cascade,
  author_id   uuid references public.profiles (id) on delete set null,
  anchor      text check (char_length(anchor) <= 400),
  line        integer check (line between 1 and 100000),
  quote       text not null default '' check (char_length(quote) <= 300),
  body        text not null check (char_length(body) between 1 and 2000),
  resolved    boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  -- A thread's first comment has a line; replies have a parent instead.
  check ((parent_id is null) = (line is not null))
);
create index if not exists session_code_comments_session on public.session_code_comments (session_id, created_at);

-- ── Access ──────────────────────────────────────────────────────────────────
-- Only the server touches these tables; browsers get nothing (RLS on, no policies).
grant select, insert, update, delete on public.session_test_cases to service_role;
grant select, insert, update, delete on public.session_code_comments to service_role;
alter table public.session_test_cases enable row level security;
alter table public.session_code_comments enable row level security;

-- CodeDuet step 9M: homework between sessions.
-- Run this once in Supabase → SQL Editor, after 013_reliability.sql. Safe to run again.
--
-- A mentor sets a problem for one of their students, with example tests (shown) and hidden tests.
-- The student writes the code in the browser and submits it. Code only ever runs in a browser, so
-- grading works like this: the student's browser gets the hidden tests' inputs (never their
-- expected outputs), runs the code on each and sends back what it printed; the server compares.
-- The mentor can run the submitted code again in their own browser to confirm the grade.
--
-- Only the server (service-role key) reaches these tables; browsers get nothing (RLS on, no
-- policies, no grants to anon or authenticated).

-- ── homework: one problem set for one student ──────────────────────────────
create table if not exists public.homework (
  id            uuid primary key default gen_random_uuid(),
  mentor_id     uuid not null references public.profiles (id) on delete cascade,
  student_id    uuid not null references public.profiles (id) on delete cascade,
  -- The session it came out of, if any (kept when that session is deleted).
  session_id    uuid references public.sessions (id) on delete set null,
  title         text not null check (char_length(title) between 1 and 160),
  problem       text not null check (char_length(problem) between 1 and 20000),
  language      text not null check (language in ('javascript', 'python')),
  starter_code  text not null default '' check (char_length(starter_code) <= 50000),
  due_at        timestamptz,
  -- assigned → submitted → (changes_requested → submitted …) → done
  status        text not null default 'assigned' check (status in ('assigned', 'submitted', 'changes_requested', 'done')),
  -- The student's work in progress, saved as they type, so they can come back to it.
  draft_code    text check (char_length(draft_code) <= 50000),
  draft_at      timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (mentor_id <> student_id)
);
create index if not exists homework_mentor on public.homework (mentor_id, created_at desc);
create index if not exists homework_student on public.homework (student_id, created_at desc);

-- ── homework_tests: what the code is checked against ───────────────────────
-- hidden = false: an example the student sees in full. hidden = true: the student never gets the
-- expected output (and gets the input only while grading).
create table if not exists public.homework_tests (
  id           uuid primary key default gen_random_uuid(),
  homework_id  uuid not null references public.homework (id) on delete cascade,
  name         text not null default '' check (char_length(name) <= 80),
  input        text not null default '' check (char_length(input) <= 10000),
  expected     text not null default '' check (char_length(expected) <= 10000),
  hidden       boolean not null default true,
  position     integer not null default 0
);
create index if not exists homework_tests_homework on public.homework_tests (homework_id, position);

-- ── homework_submissions: each time the student hands it in ────────────────
-- results: [{ "testId", "status": "pass|fail|error|timeout", "output" }] as the server graded it
-- (output is kept for the mentor; the student sees it only for example tests).
create table if not exists public.homework_submissions (
  id            uuid primary key default gen_random_uuid(),
  homework_id   uuid not null references public.homework (id) on delete cascade,
  code          text not null check (char_length(code) <= 50000),
  results       jsonb not null default '[]'::jsonb,
  passed        integer not null default 0 check (passed >= 0),
  total         integer not null default 0 check (total >= 0),
  -- Set when the mentor ran it again in their own browser.
  verified_at   timestamptz,
  verified_passed integer check (verified_passed >= 0),
  submitted_at  timestamptz not null default now()
);
create index if not exists homework_submissions_homework on public.homework_submissions (homework_id, submitted_at desc);

-- ── homework_comments: the mentor's review, by line of a submission ────────
-- A thread starts on a line (parent_id null); replies point at the thread's first comment.
create table if not exists public.homework_comments (
  id             uuid primary key default gen_random_uuid(),
  submission_id  uuid not null references public.homework_submissions (id) on delete cascade,
  parent_id      uuid references public.homework_comments (id) on delete cascade,
  author_id      uuid references public.profiles (id) on delete set null,
  line           integer check (line between 1 and 100000),
  body           text not null check (char_length(body) between 1 and 2000),
  resolved       boolean not null default false,
  created_at     timestamptz not null default now(),
  check ((parent_id is null) = (line is not null))
);
create index if not exists homework_comments_submission on public.homework_comments (submission_id, created_at);

-- ── Access ──────────────────────────────────────────────────────────────────
grant select, insert, update, delete on public.homework to service_role;
grant select, insert, update, delete on public.homework_tests to service_role;
grant select, insert, update, delete on public.homework_submissions to service_role;
grant select, insert, update, delete on public.homework_comments to service_role;
alter table public.homework enable row level security;
alter table public.homework_tests enable row level security;
alter table public.homework_submissions enable row level security;
alter table public.homework_comments enable row level security;

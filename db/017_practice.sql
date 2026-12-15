-- Step 9R: practice interviews with an AI interviewer, for when no mentor is free.
-- Gemini writes a question (with hints and private notes the student never sees), the student
-- codes and explains, and Gemini scores it on the same rubric as a mentor's mock interview (009).
-- Only the server reads this table. Run once in the Supabase SQL editor, after 016.

create table if not exists public.practice_interviews (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles (id) on delete cascade,
  language        text not null check (language in ('javascript', 'python')),
  difficulty      text not null check (difficulty in ('easy', 'medium', 'hard')),
  topic           text not null check (char_length(topic) between 1 and 60),
  title           text not null check (char_length(title) between 1 and 200),
  prompt          text not null check (char_length(prompt) between 1 and 8000),
  starter         text not null default '' check (char_length(starter) <= 4000),
  hints           jsonb not null default '[]'::jsonb,       -- three hints, from gentle to direct
  notes           text not null default '' check (char_length(notes) <= 4000),  -- what a good answer looks like (private)
  minutes         int not null check (minutes between 5 and 90),
  hints_used      int not null default 0 check (hints_used between 0 and 3),
  code            text not null default '' check (char_length(code) <= 50000),
  explanation     text not null default '' check (char_length(explanation) <= 4000),
  run_output      text not null default '' check (char_length(run_output) <= 4000),
  scores          jsonb,                                     -- { criterion: { score 1-5, note } }, as in 009
  recommendation  text check (recommendation in ('strong_yes', 'yes', 'lean_yes', 'lean_no', 'no')),
  feedback        text check (char_length(feedback) <= 4000),
  model           text,
  created_at      timestamptz not null default now(),
  submitted_at    timestamptz
);
create index if not exists practice_interviews_user_idx on public.practice_interviews (user_id, created_at desc);

grant select, insert, update, delete on public.practice_interviews to service_role;
alter table public.practice_interviews enable row level security;

-- More languages in sessions and homework: TypeScript, Lua and SQL now, and room for C, C++,
-- Ruby, PHP and Go as they are added. Every language runs in the browser (WebAssembly), never on
-- the server. AI practice interviews stay JavaScript and Python (practice_interviews keeps its rule).
-- Run once in the Supabase SQL editor, after 018. Safe to run again.

alter table public.sessions drop constraint if exists sessions_language_check;
alter table public.sessions add constraint sessions_language_check
  check (language in ('javascript', 'python', 'typescript', 'lua', 'sql', 'c', 'cpp', 'ruby', 'php', 'go'));

alter table public.code_frames drop constraint if exists code_frames_language_check;
alter table public.code_frames add constraint code_frames_language_check
  check (language in ('javascript', 'python', 'typescript', 'lua', 'sql', 'c', 'cpp', 'ruby', 'php', 'go'));

alter table public.homework drop constraint if exists homework_language_check;
alter table public.homework add constraint homework_language_check
  check (language in ('javascript', 'python', 'typescript', 'lua', 'sql', 'c', 'cpp', 'ruby', 'php', 'go'));

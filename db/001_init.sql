-- CodeDuet: initial schema for Supabase (Postgres).
-- Run once in Supabase → SQL Editor. Safe to read top to bottom; nothing here deletes data.
--
-- "users" from the brief is Supabase's own auth.users table (email, password hash, sign-in).
-- Everything the app adds about a person lives in public.profiles, one row per auth user.

create extension if not exists pgcrypto;

-- ── profiles ────────────────────────────────────────────────────────────────
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  role        text not null check (role in ('mentor', 'student')),
  full_name   text not null default '' check (char_length(full_name) <= 80),
  bio         text not null default '' check (char_length(bio) <= 500),
  skills      text[] not null default '{}',
  avatar_url  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- A profile is created automatically when someone signs up. The role comes from the
-- sign-up form (options.data.role); anything else falls back to 'student'.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, role, full_name)
  values (
    new.id,
    case when new.raw_user_meta_data ->> 'role' = 'mentor' then 'mentor' else 'student' end,
    coalesce(left(new.raw_user_meta_data ->> 'full_name', 80), '')
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ── sessions ────────────────────────────────────────────────────────────────
create table if not exists public.sessions (
  id                uuid primary key default gen_random_uuid(),
  mentor_id         uuid not null references public.profiles (id) on delete cascade,
  student_id        uuid references public.profiles (id) on delete set null, -- set when the student joins
  title             text not null check (char_length(title) between 1 and 120),
  language          text not null default 'javascript' check (language in ('javascript', 'python')),
  status            text not null default 'scheduled' check (status in ('scheduled', 'live', 'ended', 'cancelled')),
  join_code         text not null unique, -- the secret part of the invite link
  scheduled_at      timestamptz not null default now(),
  duration_minutes  int not null default 60 check (duration_minutes between 5 and 180),
  started_at        timestamptz,
  ended_at          timestamptz,
  created_at        timestamptz not null default now(),
  check (student_id is null or student_id <> mentor_id)
);
create index if not exists sessions_mentor_idx  on public.sessions (mentor_id, scheduled_at desc);
create index if not exists sessions_student_idx on public.sessions (student_id, scheduled_at desc);
create index if not exists sessions_live_idx    on public.sessions (status) where status = 'live';

-- ── messages ────────────────────────────────────────────────────────────────
create table if not exists public.messages (
  id             uuid primary key default gen_random_uuid(),
  session_id     uuid not null references public.sessions (id) on delete cascade,
  sender_id      uuid references public.profiles (id) on delete set null, -- null = system message
  kind           text not null default 'text' check (kind in ('text', 'code', 'system')),
  body           text not null check (char_length(body) between 1 and 8000),
  code_language  text,
  created_at     timestamptz not null default now()
);
create index if not exists messages_session_idx on public.messages (session_id, created_at);

-- ── code_snapshots ──────────────────────────────────────────────────────────
-- The shared editor's document, saved periodically and when a session ends. yjs_state lets a
-- session resume exactly; content is the plain text for history and the replay timeline.
create table if not exists public.code_snapshots (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references public.sessions (id) on delete cascade,
  content     text not null default '',
  yjs_state   bytea,
  language    text not null default 'javascript',
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists code_snapshots_session_idx on public.code_snapshots (session_id, created_at);

-- ── Data API access ─────────────────────────────────────────────────────────
-- Newer projects may not grant table access to the API roles automatically, so grant it here.
-- The server (service_role) does all reads and writes; signed-in browsers (authenticated) may
-- only touch profiles, and RLS below narrows that to their own row and their session partner.
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on public.profiles, public.sessions, public.messages, public.code_snapshots to service_role;
grant select, update on public.profiles to authenticated;

-- ── Row Level Security ──────────────────────────────────────────────────────
-- The Express API uses the service-role key and does its own authorization checks.
-- The browser only ever holds the anon key, so RLS is on everywhere: a person may read
-- and edit their own profile, and read the profile of someone they share a session with.
alter table public.profiles       enable row level security;
alter table public.sessions       enable row level security;
alter table public.messages       enable row level security;
alter table public.code_snapshots enable row level security;

drop policy if exists "read own profile" on public.profiles;
create policy "read own profile" on public.profiles
  for select using (auth.uid() = id);

drop policy if exists "read session partner profile" on public.profiles;
create policy "read session partner profile" on public.profiles
  for select using (
    exists (
      select 1 from public.sessions s
      where (s.mentor_id = auth.uid() and s.student_id = profiles.id)
         or (s.student_id = auth.uid() and s.mentor_id = profiles.id)
    )
  );

-- Role is fixed at sign-up: the update policy lets people change their own row, and the
-- trigger below refuses any change of role.
drop policy if exists "update own profile" on public.profiles;
create policy "update own profile" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

create or replace function public.profiles_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.role is distinct from old.role then
    raise exception 'role cannot be changed';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard
  before update on public.profiles
  for each row execute function public.profiles_guard();

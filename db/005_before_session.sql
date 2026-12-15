-- CodeDuet step 9B: before the session (templates, goals, waiting room + password, guests).
-- Run this once in Supabase → SQL Editor, after 004_room_tools.sql. Safe to run again.

-- ── sessions: template, waiting room, password ──────────────────────────────
-- template      which starting kit the mentor picked (agenda, goals and starter code come with it)
-- waiting_room  students knock and the mentor lets them in, instead of joining straight away
-- password_hash scrypt hash of the optional session password (never the password itself)
alter table public.sessions add column if not exists template text
  check (template is null or template in ('dsa', 'code_review', 'mock_interview', 'debugging'));
alter table public.sessions add column if not exists waiting_room boolean not null default false;
alter table public.sessions add column if not exists password_hash text;

-- ── session_agenda: goals live next to agenda items ─────────────────────────
-- A goal is set before the session and ticked at the end ("can explain memoization").
alter table public.session_agenda add column if not exists kind text not null default 'agenda'
  check (kind in ('agenda', 'goal'));
drop index if exists public.session_agenda_session;
create index if not exists session_agenda_session_kind on public.session_agenda (session_id, kind, position, created_at);

-- ── session_join_requests: the waiting room ─────────────────────────────────
-- One row per student who knocked on a session; the mentor admits or turns them away.
create table if not exists public.session_join_requests (
  session_id  uuid not null references public.sessions (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  status      text not null default 'pending' check (status in ('pending', 'admitted', 'denied')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (session_id, user_id)
);
create index if not exists session_join_requests_pending on public.session_join_requests (session_id, created_at) where status = 'pending';

grant select, insert, update, delete on public.session_join_requests to service_role;
alter table public.session_join_requests enable row level security;

-- ── profiles: guests ────────────────────────────────────────────────────────
-- A guest is a Supabase anonymous sign-in (no email or password yet). The server clears the flag
-- when the guest turns the account into a normal one.
alter table public.profiles add column if not exists is_guest boolean not null default false;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, role, full_name, is_guest)
  values (
    new.id,
    -- A guest is always a student, whatever the sign-up sent.
    case when new.raw_user_meta_data ->> 'role' = 'mentor' and not coalesce(new.is_anonymous, false) then 'mentor' else 'student' end,
    coalesce(left(new.raw_user_meta_data ->> 'full_name', 80), ''),
    coalesce(new.is_anonymous, false)
  );
  return new;
end;
$$;

-- Browsers may edit only these columns of their own profile (RLS still limits it to their row);
-- role and is_guest stay with the server.
revoke update on public.profiles from authenticated;
grant update (full_name, bio, skills, avatar_url) on public.profiles to authenticated;

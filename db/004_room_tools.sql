-- CodeDuet step 9A: the live room toolkit (shared agenda, bookmarks).
-- Run this once in Supabase → SQL Editor, after 003_replay_recap.sql. Safe to run again.

-- ── session_agenda: a shared checklist pinned at the top of the room ────────
-- Both people can add, rename, tick and remove items before and during the session.
create table if not exists public.session_agenda (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references public.sessions (id) on delete cascade,
  text        text not null check (char_length(text) between 1 and 200),
  done        boolean not null default false,
  position    integer not null default 0,
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists session_agenda_session on public.session_agenda (session_id, position, created_at);

-- ── session_bookmarks: moments marked during a live session ─────────────────
-- "at" is when the moment happened; the replay opens there.
create table if not exists public.session_bookmarks (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references public.sessions (id) on delete cascade,
  created_by  uuid references public.profiles (id) on delete set null,
  at          timestamptz not null default now(),
  note        text not null default '' check (char_length(note) <= 200),
  created_at  timestamptz not null default now()
);
create index if not exists session_bookmarks_session on public.session_bookmarks (session_id, at);

-- ── Access ──────────────────────────────────────────────────────────────────
-- Only the server touches these tables; browsers get nothing (RLS on, no policies).
grant select, insert, update, delete on public.session_agenda to service_role;
grant select, insert, update, delete on public.session_bookmarks to service_role;
alter table public.session_agenda enable row level security;
alter table public.session_bookmarks enable row level security;

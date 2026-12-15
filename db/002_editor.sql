-- CodeDuet step 3: the shared code editor.
-- Run this once in Supabase → SQL Editor, after 001_init.sql. Safe to run again.

-- ── session_docs ────────────────────────────────────────────────────────────
-- The live editor document of each session: one row, overwritten as people type (a few seconds
-- apart). yjs_state is the full CRDT state, so a session picks up exactly where it left off after a
-- server restart or a reconnect; content is the same code as plain text, for reading and history.
create table if not exists public.session_docs (
  session_id  uuid primary key references public.sessions (id) on delete cascade,
  yjs_state   bytea not null,
  content     text not null default '' check (char_length(content) <= 200000),
  updated_at  timestamptz not null default now()
);

-- ── code_snapshots: named versions ──────────────────────────────────────────
-- Snapshots are saved on request ("Save snapshot") and once automatically when a session ends.
alter table public.code_snapshots
  add column if not exists label text not null default '' check (char_length(label) <= 60);
alter table public.code_snapshots
  add column if not exists kind text not null default 'manual' check (kind in ('manual', 'final'));

-- ── Access ──────────────────────────────────────────────────────────────────
-- Only the server touches these tables; browsers get nothing (RLS on, no policies).
grant select, insert, update, delete on public.session_docs to service_role;
alter table public.session_docs enable row level security;

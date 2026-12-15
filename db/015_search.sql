-- CodeDuet step 9O: search past sessions by meaning ("when did we cover two pointers?").
-- Run once in the Supabase SQL editor, after 014. Safe to run again.
--
-- Each ended session is cut into small pieces ("chunks"): its recap, its live captions and its
-- chat, in windows of a few minutes. Each piece gets an embedding from Gemini (gemini-embedding-2,
-- 768 numbers, free tier) and is stored here with the moment it starts (at_ms, from the start of the
-- session), so a result can open the replay right there. A search embeds the question the same way
-- and returns the nearest pieces from sessions the person was in.

-- pgvector, in the extensions schema as Supabase recommends.
create extension if not exists vector with schema extensions;

-- ── session_chunks ──────────────────────────────────────────────────────────
create table if not exists public.session_chunks (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references public.sessions (id) on delete cascade,
  kind        text not null check (kind in ('recap', 'transcript', 'chat')),
  at_ms       integer not null default 0 check (at_ms >= 0),
  content     text not null check (char_length(content) between 1 and 4000),
  embedding   extensions.vector(768) not null,
  model       text not null check (char_length(model) <= 100),
  created_at  timestamptz not null default now()
);
create index if not exists session_chunks_session on public.session_chunks (session_id);
-- Nearest-neighbour search by cosine distance.
create index if not exists session_chunks_embedding on public.session_chunks using hnsw (embedding extensions.vector_cosine_ops);

-- ── session_search_index ───────────────────────────────────────────────────
-- Which sessions have been cut up and embedded, with which model, and whether the recap was in it
-- then (a recap written later is added on its own). error: the last failure, to retry later.
create table if not exists public.session_search_index (
  session_id  uuid primary key references public.sessions (id) on delete cascade,
  model       text not null check (char_length(model) <= 100),
  chunks      integer not null default 0 check (chunks >= 0),
  has_recap   boolean not null default false,
  indexed_at  timestamptz not null default now(),
  error       text check (error is null or char_length(error) <= 500)
);

-- ── search_session_chunks ──────────────────────────────────────────────────
-- The nearest pieces to a question, only from sessions p_user was the mentor or the student of.
-- Iterative index scans (pgvector 0.8) keep filling the result when most near pieces belong to
-- other people's sessions.
create or replace function public.search_session_chunks(p_user uuid, p_query extensions.vector(768), p_model text, p_limit integer default 20)
returns table (chunk_id uuid, session_id uuid, kind text, at_ms integer, content text, similarity double precision)
language sql
stable
set search_path = public, extensions
set hnsw.iterative_scan = 'relaxed_order'
as $$
  select c.id, c.session_id, c.kind, c.at_ms, c.content, 1 - (c.embedding <=> p_query) as similarity
  from public.session_chunks c
  join public.sessions s on s.id = c.session_id
  where (s.mentor_id = p_user or s.student_id = p_user)
    and c.model = p_model
  order by c.embedding <=> p_query
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;

-- ── Access ──────────────────────────────────────────────────────────────────
-- Only the server touches these; browsers get nothing (RLS on, no policies, function not granted).
grant select, insert, update, delete on public.session_chunks to service_role;
grant select, insert, update, delete on public.session_search_index to service_role;
alter table public.session_chunks enable row level security;
alter table public.session_search_index enable row level security;
revoke all on function public.search_session_chunks(uuid, extensions.vector, text, integer) from public, anon, authenticated;
grant execute on function public.search_session_chunks(uuid, extensions.vector, text, integer) to service_role;

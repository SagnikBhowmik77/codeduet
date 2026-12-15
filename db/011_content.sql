-- CodeDuet step 9I: content (files in chat, GitHub import, push to Gist).
-- Run this once in Supabase → SQL Editor, after 010_progress.sql. Safe to run again.
--
-- Importing public files and repos from GitHub needs nothing stored: the server reads them from
-- GitHub's public API when asked.

-- ── Files in chat ───────────────────────────────────────────────────────────
-- A 'file' message carries one attachment, kept in the private storage bucket below. body is the
-- caption, or the file name when there is none.
alter table public.messages drop constraint if exists messages_kind_check;
alter table public.messages add constraint messages_kind_check check (kind in ('text', 'code', 'system', 'file'));
alter table public.messages add column if not exists attachment_path text check (attachment_path is null or char_length(attachment_path) <= 300);
alter table public.messages add column if not exists attachment_name text check (attachment_name is null or char_length(attachment_name) between 1 and 200);
alter table public.messages add column if not exists attachment_type text check (attachment_type is null or char_length(attachment_type) <= 100);
alter table public.messages add column if not exists attachment_size integer check (attachment_size is null or attachment_size between 1 and 5242880);
alter table public.messages drop constraint if exists messages_file_has_attachment;
alter table public.messages add constraint messages_file_has_attachment
  check ((kind = 'file') = (attachment_path is not null));

-- The bucket: private (files are only reached through short-lived signed links the server
-- hands to the two people in the session), 5 MB a file, and only these kinds. No SVG or HTML,
-- which can carry scripts. The free plan holds 1 GB in all.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'chat-files',
  'chat-files',
  false,
  5242880,
  array['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'text/plain', 'text/markdown',
        'text/csv', 'application/json', 'text/x-python', 'text/javascript', 'application/zip']
)
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- ── GitHub sign-in (for pushing to a Gist) ──────────────────────────────────
-- One linked GitHub account per person. The access token is encrypted by the server
-- (AES-256-GCM with GITHUB_TOKEN_KEY) before it is stored, so the table alone does not reveal it.
create table if not exists public.github_accounts (
  user_id       uuid primary key references public.profiles (id) on delete cascade,
  github_id     bigint not null,
  login         text not null check (char_length(login) between 1 and 39),
  token_cipher  text not null check (char_length(token_cipher) <= 2000),
  scope         text not null default '',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- The Gist each person made from a session, so pushing again updates it instead of making another.
create table if not exists public.session_gists (
  session_id  uuid not null references public.sessions (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  gist_id     text not null check (char_length(gist_id) between 1 and 64),
  url         text not null check (char_length(url) <= 300),
  public      boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (session_id, user_id)
);

-- ── Access ──────────────────────────────────────────────────────────────────
-- Only the server touches these tables; browsers get nothing (RLS on, no policies). The bucket has
-- no storage policies either, so only the server's service key can read or write files.
grant select, insert, update, delete on public.github_accounts to service_role;
grant select, insert, update, delete on public.session_gists to service_role;
alter table public.github_accounts enable row level security;
alter table public.session_gists enable row level security;

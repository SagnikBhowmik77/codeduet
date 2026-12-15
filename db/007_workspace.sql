-- CodeDuet step 9D: multi-file workspace.
-- Run this once in Supabase → SQL Editor, after 006_code_tools.sql. Safe to run again.
--
-- The files themselves live in the editor's Yjs document (session_docs.yjs_state), so there is no
-- files table. Stored copies of the code (session_docs.content, code_frames.content,
-- code_snapshots.content) become a "bundle" when a session has more than one file: all the files
-- as JSON. JSON escapes make that up to about twice the text, so the 200 000-character limit on
-- those columns goes up to 450 000. All files together are still capped at 200 000 characters.

alter table public.session_docs drop constraint if exists session_docs_content_check;
alter table public.session_docs add constraint session_docs_content_check check (char_length(content) <= 450000);

alter table public.code_frames drop constraint if exists code_frames_content_check;
alter table public.code_frames add constraint code_frames_content_check check (char_length(content) <= 450000);

alter table public.code_snapshots drop constraint if exists code_snapshots_content_check;
alter table public.code_snapshots add constraint code_snapshots_content_check check (char_length(content) <= 450000);

-- ── Review threads belong to a file ─────────────────────────────────────────
-- 'main' is the first file (the one every session had before), so older threads stay where they were.
alter table public.session_code_comments
  add column if not exists file_id text not null default 'main' check (file_id ~ '^[a-z0-9]{1,16}$');

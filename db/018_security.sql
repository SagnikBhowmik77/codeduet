-- Redesign phase 5: two-step sign-in backup codes, and recent sign-ins on the Security page.
-- Run once in the Supabase SQL editor, after 017.
--
-- Backup codes: ten one-time codes shown once when two-step sign-in is set up. Only a hash is
-- kept (sha-256 of the user id and the code). Using one turns two-step sign-in off for that
-- account (the phone is lost), so the person can sign in and set it up again.

create table if not exists public.mfa_backup_codes (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  code_hash   text not null check (char_length(code_hash) = 64),
  used_at     timestamptz,
  created_at  timestamptz not null default now(),
  unique (user_id, code_hash)
);
create index if not exists mfa_backup_codes_user_idx on public.mfa_backup_codes (user_id);

grant select, insert, update, delete on public.mfa_backup_codes to service_role;
alter table public.mfa_backup_codes enable row level security;
-- No policies: only the server (service role) reads or writes these.

-- Recent sign-ins: the browser and time of each signed-in session Supabase Auth keeps
-- (auth.sessions). The auth schema is not reachable through the API, so the server asks this
-- function, which only the service role may call.
create or replace function public.recent_sign_ins(p_user uuid)
returns table (signed_in_at timestamptz, last_active_at timestamptz, user_agent text, aal text)
language sql
security definer
set search_path = ''
as $$
  select s.created_at,
         coalesce(s.refreshed_at at time zone 'utc', s.updated_at, s.created_at),
         s.user_agent,
         s.aal::text
  from auth.sessions s
  where s.user_id = p_user
  order by s.created_at desc
  limit 5;
$$;

revoke all on function public.recent_sign_ins(uuid) from public, anon, authenticated;
grant execute on function public.recent_sign_ins(uuid) to service_role;

-- Step 9P: installable app and Web Push.
-- A browser that allows notifications gives us a push subscription (an endpoint at its own push
-- service, plus two keys to encrypt with). The server sends to it with VAPID keys of its own; no
-- paid service is involved. Run once in the Supabase SQL editor, after 015.

create table if not exists public.push_subscriptions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles (id) on delete cascade,
  endpoint      text not null unique check (char_length(endpoint) between 10 and 1000 and endpoint like 'https://%'),
  p256dh        text not null check (char_length(p256dh) between 20 and 200),
  auth          text not null check (char_length(auth) between 8 and 100),
  user_agent    text check (char_length(user_agent) <= 300),
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);

-- Push can be turned off on its own, like email.
alter table public.notification_prefs add column if not exists push boolean not null default true;

-- "Your session starts in 10 minutes": one row per session and person, so it is sent once even
-- with more than one server running.
create table if not exists public.session_reminders (
  session_id  uuid not null references public.sessions (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  sent_at     timestamptz not null default now(),
  primary key (session_id, user_id)
);

grant select, insert, update, delete on public.push_subscriptions, public.session_reminders to service_role;
alter table public.push_subscriptions enable row level security;
alter table public.session_reminders enable row level security;

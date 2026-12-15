-- CodeDuet step 9J: platform and trust (mentor profiles and discovery, booking, ratings,
-- leaderboard, notifications, report and block, admin panel, audit log).
-- Run this once in Supabase → SQL Editor, after 011_content.sql. Safe to run again.
--
-- Every table here is reached only by the server (service-role key). Browsers get nothing:
-- RLS is on with no policies, and no grants to anon or authenticated.

-- ── Mentor profiles ─────────────────────────────────────────────────────────
-- Browsers can update only full_name, bio, skills and avatar_url of their own row (005), so these
-- new columns are changed only through the API.
alter table public.profiles add column if not exists headline text not null default '' check (char_length(headline) <= 120);
alter table public.profiles add column if not exists years_experience int check (years_experience is null or years_experience between 0 and 60);
alter table public.profiles add column if not exists spoken_languages text[] not null default '{}';
alter table public.profiles add column if not exists timezone text not null default 'UTC' check (char_length(timezone) <= 64);
-- A mentor appears in discovery only after choosing to (and while not suspended).
alter table public.profiles add column if not exists listed boolean not null default false;
-- Set by an admin; a suspended person cannot sign in to the API.
alter table public.profiles add column if not exists suspended_at timestamptz;
alter table public.profiles add column if not exists suspended_reason text check (suspended_reason is null or char_length(suspended_reason) <= 500);
create index if not exists profiles_listed_idx on public.profiles (listed) where listed and role = 'mentor';

-- Weekly hours a mentor offers, in the mentor's own time zone (profiles.timezone).
create table if not exists public.mentor_availability (
  id            uuid primary key default gen_random_uuid(),
  mentor_id     uuid not null references public.profiles (id) on delete cascade,
  weekday       int not null check (weekday between 0 and 6), -- 0 = Monday
  start_minute  int not null check (start_minute between 0 and 1435),
  end_minute    int not null check (end_minute between 5 and 1440),
  check (end_minute > start_minute)
);
create index if not exists mentor_availability_idx on public.mentor_availability (mentor_id, weekday);

-- ── Booking ─────────────────────────────────────────────────────────────────
-- A student asks for a time; the mentor accepts (a session is made, with the student already in
-- it) or declines. Either side may cancel before it starts.
create table if not exists public.bookings (
  id                uuid primary key default gen_random_uuid(),
  mentor_id         uuid not null references public.profiles (id) on delete cascade,
  student_id        uuid not null references public.profiles (id) on delete cascade,
  starts_at         timestamptz not null,
  duration_minutes  int not null check (duration_minutes between 15 and 180),
  topic             text not null check (char_length(topic) between 1 and 120),
  note              text not null default '' check (char_length(note) <= 1000),
  status            text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  session_id        uuid references public.sessions (id) on delete set null,
  decided_at        timestamptz,
  decline_reason    text check (decline_reason is null or char_length(decline_reason) <= 500),
  cancelled_by      uuid references public.profiles (id) on delete set null,
  created_at        timestamptz not null default now(),
  check (mentor_id <> student_id)
);
create index if not exists bookings_mentor_idx on public.bookings (mentor_id, starts_at);
create index if not exists bookings_student_idx on public.bookings (student_id, starts_at);
-- One live request or booking per mentor per start time.
create unique index if not exists bookings_slot_idx on public.bookings (mentor_id, starts_at) where status in ('pending', 'accepted');

-- ── Ratings ─────────────────────────────────────────────────────────────────
-- The student rates the mentor once per ended session (and may change it later).
create table if not exists public.session_ratings (
  session_id  uuid primary key references public.sessions (id) on delete cascade,
  mentor_id   uuid not null references public.profiles (id) on delete cascade,
  student_id  uuid not null references public.profiles (id) on delete cascade,
  stars       int not null check (stars between 1 and 5),
  comment     text not null default '' check (char_length(comment) <= 1000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists session_ratings_mentor_idx on public.session_ratings (mentor_id, created_at desc);

-- ── Notifications ───────────────────────────────────────────────────────────
create table if not exists public.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  kind        text not null check (char_length(kind) between 1 and 40),
  title       text not null check (char_length(title) between 1 and 200),
  body        text not null default '' check (char_length(body) <= 1000),
  link        text check (link is null or (char_length(link) <= 300 and link like '/%')),
  read_at     timestamptz,
  emailed_at  timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);
create index if not exists notifications_unread_idx on public.notifications (user_id) where read_at is null;

-- Which kinds of notification also come by email (all on unless switched off).
create table if not exists public.notification_prefs (
  user_id      uuid primary key references public.profiles (id) on delete cascade,
  email        boolean not null default true,
  muted_kinds  text[] not null default '{}',
  updated_at   timestamptz not null default now()
);

-- ── Report and block ────────────────────────────────────────────────────────
create table if not exists public.reports (
  id               uuid primary key default gen_random_uuid(),
  reporter_id      uuid references public.profiles (id) on delete set null,
  reported_id      uuid not null references public.profiles (id) on delete cascade,
  session_id       uuid references public.sessions (id) on delete set null,
  reason           text not null check (reason in ('harassment', 'spam', 'inappropriate', 'no_show', 'cheating', 'other')),
  details          text not null default '' check (char_length(details) <= 2000),
  status           text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  resolved_by      uuid references public.profiles (id) on delete set null,
  resolved_at      timestamptz,
  resolution_note  text check (resolution_note is null or char_length(resolution_note) <= 1000),
  created_at       timestamptz not null default now(),
  check (reporter_id is null or reporter_id <> reported_id)
);
create index if not exists reports_status_idx on public.reports (status, created_at desc);

-- Blocking someone hides you from each other in discovery, stops bookings between you, and stops
-- new sessions between you.
create table if not exists public.blocks (
  blocker_id  uuid not null references public.profiles (id) on delete cascade,
  blocked_id  uuid not null references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index if not exists blocks_blocked_idx on public.blocks (blocked_id);

-- ── Admins and the audit log ────────────────────────────────────────────────
-- Nobody can make themselves an admin through the app: add a row here by hand (see the README).
create table if not exists public.admins (
  user_id     uuid primary key references public.profiles (id) on delete cascade,
  created_at  timestamptz not null default now()
);

-- What happened, by whom: bookings, ratings, reports, blocks, admin actions, GitHub links. Rows
-- are only ever added.
create table if not exists public.audit_log (
  id           bigint generated always as identity primary key,
  actor_id     uuid references public.profiles (id) on delete set null,
  action       text not null check (char_length(action) between 1 and 60),
  target_type  text check (target_type is null or char_length(target_type) <= 40),
  target_id    text check (target_id is null or char_length(target_id) <= 80),
  details      jsonb not null default '{}',
  created_at   timestamptz not null default now()
);
create index if not exists audit_log_time_idx on public.audit_log (created_at desc);
create index if not exists audit_log_actor_idx on public.audit_log (actor_id, created_at desc);

-- ── Access ──────────────────────────────────────────────────────────────────
grant select, insert, update, delete on public.mentor_availability, public.bookings, public.session_ratings,
  public.notifications, public.notification_prefs, public.reports, public.blocks, public.admins to service_role;
grant select, insert on public.audit_log to service_role;
alter table public.mentor_availability enable row level security;
alter table public.bookings enable row level security;
alter table public.session_ratings enable row level security;
alter table public.notifications enable row level security;
alter table public.notification_prefs enable row level security;
alter table public.reports enable row level security;
alter table public.blocks enable row level security;
alter table public.admins enable row level security;
alter table public.audit_log enable row level security;

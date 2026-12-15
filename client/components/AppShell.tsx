'use client';

import { Command } from 'cmdk';
import {
  Bell,
  Bookmark,
  Bot,
  CalendarCheck,
  CalendarDays,
  ClipboardCheck,
  Compass,
  Code2,
  Gavel,
  HandHeart,
  Languages,
  LayoutDashboard,
  LibraryBig,
  LogOut,
  Menu,
  Moon,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  Contrast,
  Monitor,
  TrendingUp,
  Trophy,
  UserRound,
  Users,
  X,
  FlaskConical,
  type LucideIcon,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, homeworkApi, trustApi, type ApiError, type Me } from '@/lib/api';
import { useLang, useT } from '@/lib/i18n';
import { useRotatingExample } from '@/lib/search';
import { applyTheme, saveLang, type ThemePref } from '@/lib/prefs';
import { closeSocket } from '@/lib/socket';
import { createClient } from '@/lib/supabase/client';
import { DisplayMenu } from './Display';
import { Logo } from './Logo';
import { NotificationBell } from './Notifications';
import { InstallPrompt } from './Pwa';
import { forgetPushOnThisDevice } from './Pwa';
import { takeTour, Tour } from './Tour';
import { cn } from './ui/Button';
import { Avatar, CountBadge } from './ui/Data';
import { Dropdown, DropdownContent, DropdownItem, DropdownLabel, DropdownSeparator, DropdownTrigger } from './ui/Overlay';

// The app shell (redesign, phase 0): a sidebar on wide screens, a top bar with a menu on phones,
// and ⌘K everywhere. Every signed-in page sits inside it, so "where am I" is always answered by
// the highlighted nav item, and the same action is always in the same place.

// ── Who is signed in (loaded once per tab, shared by every page) ──

let meCache: Promise<{ me: Me; admin: boolean }> | null = null;
const ME_EVENT = 'codeduet:me';
// After a profile change: the name in the sidebar and every other reader of useMe follow at once.
export function setMe(me: Me) {
  meCache = meCache ? meCache.then((s) => ({ ...s, me })) : null;
  window.dispatchEvent(new CustomEvent<Me>(ME_EVENT, { detail: me }));
}
export function useMe() {
  const router = useRouter();
  const pathname = usePathname();
  const [state, setState] = useState<{ me: Me; admin: boolean } | null>(null);
  useEffect(() => {
    let alive = true;
    meCache ??= Promise.all([api<{ user: Me }>('/api/me'), trustApi.adminState().catch(() => ({ admin: false }))]).then(([{ user }, a]) => ({ me: user, admin: a.admin }));
    meCache.then(
      (s) => alive && setState(s),
      (err: ApiError) => {
        meCache = null;
        if (err?.status === 401) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
      },
    );
    const onMe = (e: Event) => setState((s) => s && { ...s, me: (e as CustomEvent<Me>).detail });
    window.addEventListener(ME_EVENT, onMe);
    return () => {
      alive = false;
      window.removeEventListener(ME_EVENT, onMe);
    };
  }, [router, pathname]);
  return state;
}

export async function signOut(router: ReturnType<typeof useRouter>) {
  // Step 9P: this device stops getting this person's push notifications (needs the session, so first).
  await forgetPushOnThisDevice();
  const auth = createClient().auth;
  // If Supabase refuses the sign-out (say the account was deleted), still forget it in this browser.
  const { error } = await auth.signOut();
  if (error) await auth.signOut({ scope: 'local' });
  meCache = null;
  closeSocket();
  router.replace('/login');
  router.refresh();
}

// ── Where you can go ──

// paletteOnly: reachable from ⌘K, not listed in the sidebar (it sits under another page there).
type NavItem = { href: string; label: string; icon: LucideIcon; keywords?: string; paletteOnly?: boolean };
function navFor(me: Me | null, admin: boolean): { title: string; items: NavItem[] }[] {
  const mentor = me?.role === 'mentor';
  return [
    {
      title: 'Home',
      items: [
        { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, keywords: 'home sessions' },
        { href: '/calendar', label: 'Calendar', icon: CalendarDays, keywords: 'schedule ics' },
        { href: '/bookings', label: 'Bookings', icon: CalendarCheck, keywords: 'requests' },
      ],
    },
    {
      title: 'Learn',
      items: [
        { href: '/homework', label: 'Homework', icon: ClipboardCheck, keywords: 'assignments tests' },
        { href: '/practice', label: 'Practice interview', icon: Bot, keywords: 'ai interviewer mock' },
        { href: '/practice/library', label: 'Practise with tests', icon: FlaskConical, keywords: 'problems classics library no ai offline', paletteOnly: true },
        { href: '/search', label: 'Search sessions', icon: Search, keywords: 'find recap transcript chat' },
        { href: '/progress', label: 'Progress', icon: TrendingUp, keywords: 'streak badges skills' },
        { href: '/leaderboard', label: 'Leaderboard', icon: Trophy },
        { href: '/snippets', label: 'Snippets', icon: Code2, keywords: 'code library' },
        { href: '/resources', label: 'Resources', icon: Bookmark, keywords: 'links' },
        ...(mentor ? [{ href: '/questions', label: 'Question bank', icon: LibraryBig, keywords: 'interview problems' }] : []),
      ],
    },
    {
      title: 'People',
      items: [mentor ? { href: '/mentor-profile', label: 'Mentor page', icon: UserRound, keywords: 'profile hours listing' } : { href: '/mentors', label: 'Find a mentor', icon: Users, keywords: 'book discover' }],
    },
    {
      title: 'Account',
      items: [
        { href: '/settings', label: 'Settings', icon: Settings, keywords: 'profile theme language password account appearance' },
        { href: '/notifications', label: 'Notifications', icon: Bell, keywords: 'push email' },
        { href: '/security', label: 'Security', icon: ShieldCheck, keywords: 'two-step 2fa password' },
        { href: '/safety', label: 'Safety', icon: HandHeart, keywords: 'block report' },
        ...(admin ? [{ href: '/admin', label: 'Admin', icon: Gavel, keywords: 'reports audit suspend' }] : []),
      ],
    },
  ];
}
// Homework waiting on you: for a student, to do or changes asked; for a mentor, handed in and not yet
// reviewed. Fetched again on every page change, so handing in or reviewing updates it.
function useHomeworkCount(me: Me | null, pathname: string) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!me) return;
    let alive = true;
    const waiting = me.role === 'mentor' ? ['submitted'] : ['assigned', 'changes_requested'];
    homeworkApi
      .list()
      .then((items) => alive && setCount(items.filter((h) => waiting.includes(h.status)).length))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [me, pathname]);
  return count;
}

const isActive = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);

function NavLinks({ groups, pathname, counts = {}, onNavigate }: { groups: ReturnType<typeof navFor>; pathname: string; counts?: Record<string, number>; onNavigate?: () => void }) {
  const t = useT();
  return (
    <nav aria-label={t('Main')} data-tour="nav" className="flex flex-col gap-5">
      {groups.map((g) => (
        <div key={g.title} className="flex flex-col gap-0.5">
          <p className="px-3 pb-1 text-2xs font-semibold uppercase tracking-[0.12em] text-ink-500">{t(g.title)}</p>
          {g.items.filter((item) => !item.paletteOnly).map((item) => {
            const active = isActive(pathname, item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onNavigate}
                aria-current={active ? 'page' : undefined}
                className={cn('group relative flex h-9 items-center gap-3 rounded-lg px-3 text-sm transition-colors duration-fast ease-out', active ? 'bg-ink-800/80 text-ink-100' : 'text-ink-300 hover:bg-ink-800/50 hover:text-ink-100')}
              >
                {active && <motion.span layoutId="nav-active" className="absolute inset-y-2 -left-px w-0.5 rounded-full bg-accent" transition={{ type: 'spring', stiffness: 400, damping: 32 }} />}
                <Icon className={cn('size-4 shrink-0 transition-colors duration-fast', active ? 'text-accent' : 'text-ink-500 group-hover:text-ink-300')} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{t(item.label)}</span>
                {counts[item.href] ? <CountBadge count={counts[item.href]} label={t('{0} waiting', counts[item.href])} /> : null}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

function UserMenu({ me }: { me: Me }) {
  const t = useT();
  const router = useRouter();
  return (
    <Dropdown>
      <DropdownTrigger className="flex w-full items-center gap-3 rounded-xl border border-transparent p-2 text-left transition-colors duration-fast hover:border-line hover:bg-ink-800/50">
        <Avatar name={me.fullName} src={me.avatarUrl} size={32} role={me.role === 'mentor' ? 'mentor' : 'student'} />
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-medium text-ink-100">{me.fullName}</span>
          <span className="text-xs capitalize text-ink-500">{t(me.role === 'mentor' ? 'Mentor' : 'Student')}</span>
        </span>
      </DropdownTrigger>
      <DropdownContent align="start" className="w-56">
        <DropdownLabel>{me.isGuest ? t('Guest') : me.email}</DropdownLabel>
        <DropdownItem icon={<Settings />} onSelect={() => router.push('/settings')}>
          {t('Settings')}
        </DropdownItem>
        <DropdownItem icon={<ShieldCheck />} onSelect={() => router.push('/security')}>
          {t('Security')}
        </DropdownItem>
        <DropdownItem icon={<Bell />} onSelect={() => router.push('/notifications')}>
          {t('Notifications')}
        </DropdownItem>
        <DropdownSeparator />
        <DropdownItem icon={<LogOut />} onSelect={() => void signOut(router)}>
          {t('Log out')}
        </DropdownItem>
      </DropdownContent>
    </Dropdown>
  );
}

function SearchButton({ onOpen, compact }: { onOpen: () => void; compact?: boolean }) {
  const t = useT();
  const [mac, setMac] = useState(false);
  useEffect(() => setMac(/Mac|iPhone|iPad/.test(navigator.platform)), []);
  if (compact) {
    return (
      <button type="button" onClick={onOpen} aria-label={t('Search or jump to…')} data-tour="search" className="grid size-10 place-items-center rounded-xl text-ink-300 transition-colors duration-fast hover:bg-ink-800 hover:text-ink-100">
        <Search className="size-[18px]" aria-hidden="true" />
      </button>
    );
  }
  return (
    <button type="button" onClick={onOpen} data-tour="search" className="flex h-9 w-full items-center gap-2.5 rounded-xl border border-line bg-ink-900/60 px-3 text-sm text-ink-500 shadow-highlight transition-colors duration-fast hover:border-line-strong hover:text-ink-300">
      <Search className="size-4" aria-hidden="true" />
      <span className="flex-1 truncate text-left">{t('Ask about your sessions…')}</span>
      <kbd className="kbd">{mac ? '⌘' : 'Ctrl'}</kbd>
      <kbd className="kbd">K</kbd>
    </button>
  );
}

// ── ⌘K: go anywhere, search your sessions, switch theme or language ──

const THEMES: { id: ThemePref; label: string; icon: LucideIcon }[] = [
  { id: 'system', label: 'Match my device', icon: Monitor },
  { id: 'dark', label: 'Dark', icon: Moon },
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'contrast', label: 'High contrast', icon: Contrast },
];

function CommandPalette({ open, onOpenChange, groups }: { open: boolean; onOpenChange: (o: boolean) => void; groups: ReturnType<typeof navFor> }) {
  const t = useT();
  const lang = useLang();
  const router = useRouter();
  const [query, setQuery] = useState('');
  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);
  // While the box is empty, it suggests a question to ask, a different one every few seconds.
  const example = useRotatingExample(open && !query);
  const run = (fn: () => void) => {
    onOpenChange(false);
    fn();
  };
  const item = 'flex h-10 cursor-pointer items-center gap-3 rounded-lg px-3 text-sm text-ink-300 outline-none data-[selected=true]:bg-ink-800 data-[selected=true]:text-ink-100 [&_svg]:size-4 [&_svg]:text-ink-500';
  const heading = '[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1.5 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-2xs [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-[0.12em] [&_[cmdk-group-heading]]:text-ink-500';
  return (
    <Command.Dialog
      open={open}
      onOpenChange={onOpenChange}
      label={t('Search or jump to…')}
      overlayClassName="fixed inset-0 z-overlay bg-ink-950/70 backdrop-blur-sm"
      contentClassName="fixed left-1/2 top-[12vh] z-palette w-[calc(100vw-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-2xl border border-line-strong bg-overlay shadow-float animate-fade-up"
    >
      <div className="flex items-center gap-3 border-b border-line px-4">
        <Search className="size-[18px] shrink-0 text-ink-500" aria-hidden="true" />
        <Command.Input value={query} onValueChange={setQuery} placeholder={`${t('Ask about your sessions…')} ${t('e.g. {0}', t(example))}`} className="h-14 flex-1 bg-transparent text-[15px] text-ink-100 outline-none placeholder:text-ink-500" />
        <kbd className="kbd">Esc</kbd>
      </div>
      <Command.List className={cn('max-h-[60vh] overflow-y-auto p-2', heading)}>
        <Command.Empty className="px-3 py-6 text-center text-sm text-ink-500">{t('Nothing matches. Press Enter to search your sessions.')}</Command.Empty>
        {query.trim().length > 1 && (
          <Command.Group heading={t('Your sessions')}>
            <Command.Item value={`search sessions ${query}`} onSelect={() => run(() => router.push(`/search?q=${encodeURIComponent(query.trim())}`))} className={item}>
              <Search aria-hidden="true" />
              {t('Search your sessions for “{0}”', query.trim())}
            </Command.Item>
          </Command.Group>
        )}
        {groups.map((g) => (
          <Command.Group key={g.title} heading={t(g.title)}>
            {g.items.map((n) => {
              const Icon = n.icon;
              return (
                <Command.Item key={n.href} value={`${t(n.label)} ${n.label} ${n.keywords ?? ''}`} onSelect={() => run(() => router.push(n.href))} className={item}>
                  <Icon aria-hidden="true" />
                  {t(n.label)}
                </Command.Item>
              );
            })}
          </Command.Group>
        ))}
        <Command.Group heading={t('Theme')}>
          {THEMES.map((th) => {
            const Icon = th.icon;
            return (
              <Command.Item key={th.id} value={`theme ${th.label} ${t(th.label)}`} onSelect={() => run(() => applyTheme(th.id))} className={item}>
                <Icon aria-hidden="true" />
                {t('Theme: {0}', t(th.label))}
              </Command.Item>
            );
          })}
        </Command.Group>
        <Command.Group heading={t('Language')}>
          <Command.Item
            value="language english hindi हिन्दी"
            onSelect={() =>
              run(() => {
                const next = lang === 'hi' ? 'en' : 'hi';
                saveLang(next);
                document.documentElement.lang = next;
                router.refresh();
              })
            }
            className={item}
          >
            <Languages aria-hidden="true" />
            {lang === 'hi' ? 'Switch to English' : 'हिन्दी में देखें'}
          </Command.Item>
        </Command.Group>
        <Command.Group heading={t('Help')}>
          <Command.Item value="take the tour help guide walkthrough" onSelect={() => run(() => window.setTimeout(takeTour, 150))} className={item}>
            <Compass aria-hidden="true" />
            {t('Take the tour')}
          </Command.Item>
        </Command.Group>
      </Command.List>
    </Command.Dialog>
  );
}

// ── The shell ──

export function AppShell({ children, crumbs }: { children: React.ReactNode; crumbs?: { href?: string; label: string }[] }) {
  const t = useT();
  const pathname = usePathname();
  const state = useMe();
  const groups = navFor(state?.me ?? null, state?.admin ?? false);
  const counts = { '/homework': useHomeworkCount(state?.me ?? null, pathname) };
  const [palette, setPalette] = useState(false);
  const [menu, setMenu] = useState(false);
  const openPalette = useCallback(() => setPalette(true), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => setMenu(false), [pathname]);
  // Where am I: the breadcrumb a page gives, or else the nav item it belongs to.
  const here = groups.flatMap((g) => g.items).find((n) => isActive(pathname, n.href));
  const trail: { href?: string; label: string }[] = [...(crumbs ?? [])];
  if (here && !trail.some((c) => c.href === here.href)) trail.push({ label: here.label });

  return (
    <div data-app-shell className="min-h-dvh">
      {/* Sidebar (wide screens) */}
      <aside className="glass fixed inset-y-0 left-0 z-sticky hidden w-[248px] flex-col gap-5 border-r border-line px-3 py-4 lg:flex">
        <div className="px-2 pt-1">
          <Logo href="/dashboard" />
        </div>
        <SearchButton onOpen={openPalette} />
        <div className="-mx-1 flex-1 overflow-y-auto px-1">
          <NavLinks groups={groups} pathname={pathname} counts={counts} />
        </div>
        {state ? <UserMenu me={state.me} /> : <div className="skeleton h-12 rounded-xl" />}
      </aside>

      <div className="lg:pl-[248px]">
        {/* Top bar */}
        <header className="glass sticky top-0 z-sticky flex h-14 items-center gap-2 border-b border-line px-3 sm:px-6">
          <button type="button" onClick={() => setMenu(true)} aria-label={t('Open menu')} aria-expanded={menu} data-tour="nav" className="grid size-10 place-items-center rounded-xl text-ink-300 transition-colors duration-fast hover:bg-ink-800 hover:text-ink-100 lg:hidden">
            <Menu className="size-5" aria-hidden="true" />
          </button>
          <div className="lg:hidden">
            <Logo href="/dashboard" />
          </div>
          {trail.length > 0 && (
            <nav aria-label={t('Breadcrumb')} className="hidden min-w-0 items-center gap-2 text-sm lg:flex">
              {trail.map((c, i) => (
                <span key={i} className="flex min-w-0 items-center gap-2">
                  {i > 0 && <span className="text-ink-700" aria-hidden="true">/</span>}
                  {c.href ? (
                    <Link href={c.href} className="truncate text-ink-500 transition-colors duration-fast hover:text-ink-100">
                      {t(c.label)}
                    </Link>
                  ) : (
                    <span className="truncate text-ink-100" aria-current="page">
                      {t(c.label)}
                    </span>
                  )}
                </span>
              ))}
            </nav>
          )}
          <div className="ml-auto flex items-center gap-1">
            <SearchButton onOpen={openPalette} compact />
            <span data-tour="notifications" className="inline-flex">
              <NotificationBell />
            </span>
            <span data-tour="display" className="inline-flex">
              <DisplayMenu />
            </span>
          </div>
        </header>

        <main id="main" tabIndex={-1} className="page-fill flex min-h-[calc(100dvh-3.5rem)] w-full animate-fade-up flex-col gap-8 px-4 py-8 outline-none sm:px-6 lg:px-8 lg:py-8 2xl:px-10">
          {children}
        </main>
      </div>

      {/* Menu (phones and tablets) */}
      <AnimatePresence>
        {menu && (
          <>
            <motion.div key="scrim" className="fixed inset-0 z-overlay bg-ink-950/70 backdrop-blur-sm lg:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.22 }} onClick={() => setMenu(false)} />
            <motion.aside
              key="menu"
              role="dialog"
              aria-modal="true"
              aria-label={t('Menu')}
              className="fixed inset-y-0 left-0 z-modal flex w-[min(300px,85vw)] flex-col gap-5 border-r border-line-strong bg-overlay px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 shadow-float lg:hidden"
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
              onKeyDown={(e) => e.key === 'Escape' && setMenu(false)}
            >
              <div className="flex items-center justify-between px-2">
                <Logo href="/dashboard" />
                <button type="button" autoFocus onClick={() => setMenu(false)} aria-label={t('Close menu')} className="grid size-10 place-items-center rounded-xl text-ink-300 hover:bg-ink-800">
                  <X className="size-5" aria-hidden="true" />
                </button>
              </div>
              <div className="-mx-1 flex-1 overflow-y-auto px-1">
                <NavLinks groups={groups} pathname={pathname} counts={counts} onNavigate={() => setMenu(false)} />
              </div>
              {state && <UserMenu me={state.me} />}
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      <CommandPalette open={palette} onOpenChange={setPalette} groups={groups} />
      <Tour userId={state?.me.id ?? null} active={pathname === '/dashboard'} />
      {/* Phase 5: after the second visit or the first finished session; never on the first load. */}
      <InstallPrompt />
    </div>
  );
}

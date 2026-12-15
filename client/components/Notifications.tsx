'use client';

import { AlarmClock, Bell, CalendarCheck, CalendarPlus, CalendarX, ClipboardCheck, DoorOpen, Flag, Mail, Star, UserCog, type LucideIcon } from 'lucide-react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { NOTIFICATION_KINDS, notificationsApi, type AppNotification, type NotificationKind, type NotificationPrefs } from '@/lib/api';
import { useSocketEvent } from '@/lib/socket';
import { useT } from '@/lib/i18n';
import { FormError } from './AuthShell';
import { errorText, PageShell } from './Progress';
import { PushDevice } from './Pwa';
import { Button, cn } from './ui/Button';
import { Card, Skeleton } from './ui/Data';
import { Switch } from './ui/Field';
import { EmptyState, ErrorState, Illustration, PageHeader } from './ui/States';

// Step 9J part 2, redesigned in phase 5: the bell (live through the socket) and the notification
// center: grouped Today / Earlier, an icon per kind, deep links, and settings with a switch per kind.

type Tr = ReturnType<typeof useT>;

const KIND_ICON: Record<NotificationKind, LucideIcon> = {
  booking_requested: CalendarPlus,
  booking_answered: CalendarCheck,
  booking_cancelled: CalendarX,
  rating_received: Star,
  report_update: Flag,
  account: UserCog,
  homework: ClipboardCheck,
  session_soon: AlarmClock,
  admitted: DoorOpen,
};

// The settings, in three short groups instead of one long list.
const KIND_GROUPS: { title: string; kinds: NotificationKind[] }[] = [
  { title: 'Sessions and bookings', kinds: ['session_soon', 'admitted', 'booking_requested', 'booking_answered', 'booking_cancelled'] },
  { title: 'Homework and ratings', kinds: ['homework', 'rating_received'] },
  { title: 'Account', kinds: ['account', 'report_update'] },
];
const kindLabel = (k: NotificationKind) => NOTIFICATION_KINDS.find((x) => x.id === k)?.label ?? k;

const ago = (iso: string, tr: Tr) => {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return tr('just now');
  if (s < 3600) return tr('{0} min ago', Math.floor(s / 60));
  if (s < 86_400) return tr('{0} h ago', Math.floor(s / 3600));
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
};

const isToday = (iso: string) => new Date(iso).toDateString() === new Date().toDateString();
function groups(items: AppNotification[]) {
  const today = items.filter((n) => isToday(n.createdAt));
  const earlier = items.filter((n) => !isToday(n.createdAt));
  return [
    { id: 'today', title: 'Today', items: today },
    { id: 'earlier', title: 'Earlier', items: earlier },
  ].filter((g) => g.items.length > 0);
}

function useNotifications() {
  const [items, setItems] = useState<AppNotification[] | null>(null);
  const [unread, setUnread] = useState(0);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    notificationsApi.list().then(
      (r) => {
        setItems(r.notifications);
        setUnread(r.unread);
        setFailed(false);
      },
      () => setFailed(true),
    );
  }, []);
  useEffect(() => {
    load();
    // The socket brings new ones; a refresh on focus covers anything missed while asleep.
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, [load]);
  useSocketEvent<{ notification: AppNotification; unread: number }>('notification', (m) => {
    setItems((x) => [m.notification, ...(x ?? []).filter((n) => n.id !== m.notification.id)].slice(0, 50));
    setUnread(m.unread);
  });
  const markRead = useCallback(
    async (ids?: string[]) => {
      const at = new Date().toISOString();
      setItems((x) => (x ?? []).map((n) => (!ids || ids.includes(n.id) ? { ...n, readAt: n.readAt ?? at } : n)));
      try {
        setUnread((await notificationsApi.read(ids)).unread);
      } catch {
        load();
      }
    },
    [load],
  );
  return { items, unread, failed, load, markRead };
}

// One notification: its kind's icon (with a dot while unread), the title, when, and the text.
// With a link it is a real link (it can open in a new tab); opening it marks it read.
function Item({ n, onOpen }: { n: AppNotification; onOpen: (n: AppNotification) => void }) {
  const tr = useT();
  const Icon = KIND_ICON[n.kind] ?? Bell;
  const body = (
    <>
      <span aria-hidden className={cn('relative mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl border', n.readAt ? 'border-line bg-ink-900 text-ink-500' : 'border-accent/30 bg-accent/10 text-accent')}>
        <Icon className="size-4" />
        {!n.readAt && <span className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full bg-accent ring-2 ring-overlay" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className={cn('text-sm', n.readAt ? 'text-ink-300' : 'font-medium text-ink-100')}>
            {!n.readAt && <span className="sr-only">{tr('Unread:')} </span>}
            {tr(n.title)}
          </span>
          <time dateTime={n.createdAt} className="shrink-0 text-2xs text-ink-500">
            {ago(n.createdAt, tr)}
          </time>
        </span>
        <span className="mt-0.5 line-clamp-2 block text-xs text-ink-300">{n.body}</span>
        {n.emailedAt && (
          <span className="mt-1 inline-flex items-center gap-1 text-2xs text-ink-500">
            <Mail aria-hidden className="size-3" />
            {tr('Also emailed')}
          </span>
        )}
      </span>
    </>
  );
  const cls = 'flex w-full gap-3 rounded-xl px-2.5 py-2.5 text-left transition-colors duration-fast hover:bg-ink-800/70 focus-visible:bg-ink-800/70';
  return n.link ? (
    <Link href={n.link} onClick={() => onOpen(n)} className={cls}>
      {body}
    </Link>
  ) : (
    <button type="button" onClick={() => onOpen(n)} className={cls}>
      {body}
    </button>
  );
}

function Grouped({ items, onOpen, headingLevel = 3 }: { items: AppNotification[]; onOpen: (n: AppNotification) => void; headingLevel?: 2 | 3 }) {
  const tr = useT();
  const H = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <>
      {groups(items).map((g) => (
        <section key={g.id} aria-labelledby={`notes-${g.id}-${headingLevel}`} className="flex flex-col">
          <H id={`notes-${g.id}-${headingLevel}`} className="px-2.5 pb-1 pt-2 text-2xs font-semibold uppercase tracking-wider text-ink-500">
            {tr(g.title)}
          </H>
          <ul className="flex flex-col">
            {g.items.map((n) => (
              <li key={n.id}>
                <Item n={n} onOpen={onOpen} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function LoadingRows({ rows = 3 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-3 p-2.5" aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex gap-3">
          <Skeleton className="size-9 rounded-xl" />
          <div className="flex flex-1 flex-col gap-1.5 pt-1">
            <Skeleton className="h-3 w-2/3" />
            <Skeleton className="h-3 w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

// A Radix popover, modal: focus moves in and comes back to the bell, Escape and an outside click
// close it, and the page behind is hidden from screen readers while it is open.
export function NotificationBell() {
  const tr = useT();
  const { items, unread, failed, load, markRead } = useNotifications();
  const [open, setOpen] = useState(false);

  const openItem = (n: AppNotification) => {
    if (!n.readAt) void markRead([n.id]);
    setOpen(false);
  };
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen} modal>
      <PopoverPrimitive.Trigger
        aria-label={unread ? tr('Notifications, {0} unread', unread) : tr('Notifications')}
        className="relative grid size-10 place-items-center rounded-xl text-ink-300 transition-colors duration-fast ease-out hover:bg-ink-800 hover:text-ink-100 data-[state=open]:bg-ink-800 data-[state=open]:text-ink-100"
      >
        <Bell aria-hidden className="size-[18px]" />
        {unread > 0 && <span className="absolute right-1 top-1 min-w-4 rounded-full bg-accent px-1 text-center text-[10px] font-semibold leading-4 text-ink-950 ring-2 ring-ink-950">{unread > 99 ? '99+' : unread}</span>}
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="end"
          sideOffset={8}
          collisionPadding={12}
          aria-label={tr('Notifications')}
          className="z-dropdown flex w-[min(24rem,calc(100vw-1.5rem))] animate-fade-up flex-col rounded-2xl border border-line-strong bg-overlay shadow-float outline-none"
        >
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <span className="text-sm font-semibold text-ink-100">{tr('Notifications')}</span>
            {unread > 0 && (
              <button type="button" onClick={() => void markRead()} className="rounded-md px-1.5 py-0.5 text-xs font-medium text-accent hover:bg-accent/10">
                {tr('Mark all read')}
              </button>
            )}
          </div>
          <div className="max-h-[min(26rem,70vh)] overflow-auto px-1.5 pb-1.5">
            {items === null && !failed && <LoadingRows />}
            {items === null && failed && (
              <div className="flex flex-col items-start gap-2 p-3 text-sm text-ink-300">
                {tr('Notifications did not load.')}
                <Button size="sm" variant="secondary" onClick={load}>
                  {tr('Try again')}
                </Button>
              </div>
            )}
            {items?.length === 0 && (
              <div className="flex flex-col items-center gap-2 px-4 py-6 text-center">
                <Illustration kind="bell" className="size-16" />
                <p className="text-sm font-medium text-ink-100">{tr('You’re all caught up')}</p>
                <p className="text-xs text-ink-300">{tr('Booking requests, homework and reminders show up here.')}</p>
              </div>
            )}
            {items && items.length > 0 && <Grouped items={items.slice(0, 12)} onOpen={openItem} />}
          </div>
          <Link href="/notifications" onClick={() => setOpen(false)} className="border-t border-line px-4 py-2.5 text-center text-xs font-medium text-accent hover:bg-ink-800/50">
            {tr('All notifications and settings')}
          </Link>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

export function NotificationsPage() {
  const tr = useT();
  const { items, unread, failed, load, markRead } = useNotifications();
  return (
    <PageShell>
      <PageHeader
        eyebrow={tr('Account')}
        title={tr('Notifications')}
        description={items ? `${tr('The latest 50.')} ${unread ? tr('{0} unread.', unread) : tr('All read.')}` : tr('The latest 50.')}
        actions={
          unread > 0 ? (
            <Button variant="secondary" onClick={() => void markRead()}>
              {tr('Mark all read')}
            </Button>
          ) : undefined
        }
      />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card className="p-2">
          {items === null && !failed && <LoadingRows rows={5} />}
          {items === null && failed && <ErrorState title={tr('Notifications did not load.')} onRetry={load} />}
          {items?.length === 0 && <EmptyState kind="bell" title={tr('You’re all caught up')} body={tr('Booking requests, homework, ratings and reminders show up here.')} />}
          {items && items.length > 0 && <Grouped items={items} headingLevel={2} onOpen={(x) => void (x.readAt || markRead([x.id]))} />}
        </Card>
        <Settings />
      </div>
    </PageShell>
  );
}

function Settings() {
  const tr = useT();
  const [prefs, setPrefs] = useState<NotificationPrefs | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    notificationsApi.prefs().then(setPrefs, (e) => setError(errorText(e)));
  }, []);
  async function save(next: { email: boolean; push?: boolean; mutedKinds: NotificationKind[] }) {
    if (!prefs) return;
    const before = prefs;
    setPrefs({ ...prefs, ...next });
    setSaved(false);
    setError(null);
    try {
      setPrefs(await notificationsApi.setPrefs(next));
      setSaved(true);
    } catch (e) {
      setPrefs(before);
      setError(errorText(e));
    }
  }
  return (
    <Card className="flex flex-col gap-4 p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-ink-100">{tr('Settings')}</h2>
        <p role="status" className="text-xs text-success">
          {saved && tr('Saved.')}
        </p>
      </div>
      <FormError message={tr(error)} />
      {!prefs && !error && (
        <div className="flex flex-col gap-3" aria-hidden>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-6 w-full" />
          ))}
        </div>
      )}
      {prefs && (
        <>
          <div className="flex flex-col gap-3">
            <Switch
              label={tr('Also send them by email')}
              description={!prefs.emailAvailable ? tr('Needs an account with an email address (and email set up on the server).') : undefined}
              checked={prefs.email && prefs.emailAvailable}
              disabled={!prefs.emailAvailable}
              onCheckedChange={(v) => void save({ email: v, mutedKinds: prefs.mutedKinds })}
            />
            <Switch
              label={tr('Push notifications to my devices')}
              description={tr('On each phone or computer, turn push on below. Works when CodeDuet is closed.')}
              checked={prefs.push && prefs.pushAvailable}
              disabled={!prefs.pushAvailable}
              onCheckedChange={(v) => void save({ email: prefs.email, push: v, mutedKinds: prefs.mutedKinds })}
            />
            <PushDevice
              available={prefs.pushAvailable}
              onTurnedOn={() => {
                if (!prefs.push) void save({ email: prefs.email, push: true, mutedKinds: prefs.mutedKinds });
              }}
            />
          </div>
          <div className="flex flex-col gap-4 border-t border-line pt-4">
            <p className="text-xs text-ink-300">{tr('Notify me about')}</p>
            {KIND_GROUPS.map((g) => (
              <fieldset key={g.title} className="flex flex-col gap-2.5">
                <legend className="mb-2 text-2xs font-semibold uppercase tracking-wider text-ink-500">{tr(g.title)}</legend>
                {g.kinds.map((k) => {
                  const Icon = KIND_ICON[k];
                  return (
                    <Switch
                      key={k}
                      label={
                        <span className="flex items-center gap-2">
                          <Icon aria-hidden className="size-4 shrink-0 text-ink-500" />
                          {tr(kindLabel(k))}
                        </span>
                      }
                      checked={!prefs.mutedKinds.includes(k)}
                      onCheckedChange={(v) => void save({ email: prefs.email, mutedKinds: v ? prefs.mutedKinds.filter((x) => x !== k) : [...prefs.mutedKinds, k] })}
                    />
                  );
                })}
              </fieldset>
            ))}
          </div>
        </>
      )}
    </Card>
  );
}

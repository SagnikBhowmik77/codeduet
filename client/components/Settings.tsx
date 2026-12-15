'use client';

import { Ban, Bell, Check, ChevronRight, KeyRound, Languages, LogOut, Mail, MonitorSmartphone, Palette, Pencil, ShieldCheck, UserRound, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { notificationsApi, trustApi, type Me, type NotificationPrefs } from '@/lib/api';
import { useLang, useT } from '@/lib/i18n';
import { applyTheme, parseTheme, saveLang, THEME_COOKIE, type Lang, type Theme, type ThemePref } from '@/lib/prefs';
import { setMe, signOut, useMe } from './AppShell';
import { FormError } from './AuthShell';
import { GuestBanner } from './BeforeSession';
import { ProfileForm } from './ProfileForm';
import { errorText, PageShell } from './Progress';
import { verifiedFactor } from './TwoStep';
import { Button, cn } from './ui/Button';
import { Badge, Skeleton } from './ui/Data';
import { Switch } from './ui/Field';
import { Panel, ProfileCover } from './ui/Panel';
import { PageHeader } from './ui/States';

// Settings (redesign, phase 6): one page for "where do I change…". Your profile and how the app looks
// are edited here; sign-in, notifications and safety show where they stand now and link to the page
// that owns them, so nothing is kept in two places.

export function SettingsPage() {
  const tr = useT();
  const me = useMe()?.me ?? null;
  return (
    <PageShell>
      <PageHeader eyebrow={tr('Account')} title={tr('Settings')} description={tr('Your profile, how CodeDuet looks, and how you sign in.')} />
      {!me ? (
        <div role="status" aria-label={tr('Loading…')} className="flex flex-col gap-4">
          <Skeleton className="h-64 rounded-2xl" />
          <div className="grid gap-4 lg:grid-cols-2">
            <Skeleton className="h-56 rounded-2xl" />
            <Skeleton className="h-56 rounded-2xl" />
          </div>
        </div>
      ) : (
        <>
          {me.isGuest && <GuestBanner onSaved={() => window.location.reload()} />}
          <ProfileSection me={me} />
          <Appearance />
          <div className="grid gap-4 lg:grid-cols-2">
            <SignInSection me={me} />
            <NotificationsSection />
            <SafetySection />
            <SignOutSection me={me} />
          </div>
        </>
      )}
    </PageShell>
  );
}

// ── Profile: the cover everyone sees, and the form to change it ──

function ProfileSection({ me }: { me: Me }) {
  const tr = useT();
  const [editing, setEditing] = useState(false);
  const mentor = me.role === 'mentor';
  return (
    <ProfileCover
      seed={me.id}
      name={me.fullName}
      src={me.avatarUrl}
      role={me.role}
      actions={
        !editing && (
          <>
            {mentor && (
              <Button asChild variant="ghost">
                <Link href="/mentor-profile">
                  <UserRound aria-hidden="true" />
                  {tr('Mentor page')}
                </Link>
              </Button>
            )}
            <Button variant="secondary" onClick={() => setEditing(true)}>
              <Pencil aria-hidden="true" />
              {tr('Edit profile')}
            </Button>
          </>
        )
      }
    >
      {editing ? (
        <div className="flex max-w-2xl flex-col gap-4">
          <div>
            <h2 className="text-lg font-semibold tracking-heading text-ink-100">{tr('Edit profile')}</h2>
            <p className="text-sm text-ink-300">{tr(mentor ? 'Students see this on your card.' : 'Your mentor sees this.')}</p>
          </div>
          <ProfileForm
            me={me}
            onCancel={() => setEditing(false)}
            onSaved={(u) => {
              setMe(u);
              setEditing(false);
              toast.success(tr('Profile saved.'));
            }}
          />
        </div>
      ) : (
        <>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-semibold tracking-heading text-ink-100">{me.fullName}</h2>
              <Badge tone={me.isGuest ? 'neutral' : mentor ? 'accent' : 'student'}>{me.isGuest ? tr('Guest') : mentor ? tr('Mentor') : tr('Student')}</Badge>
            </div>
            {!me.isGuest && <p className="break-all text-sm text-ink-500">{me.email}</p>}
          </div>
          <p className="max-w-prose text-sm leading-relaxed text-ink-300">
            {me.bio || tr(mentor ? 'Add a short bio and your skills so students know what you teach.' : 'Add a short bio and the skills you are working on, for your mentor.')}
          </p>
          {me.skills.length > 0 && (
            <ul className="flex flex-wrap gap-1.5" aria-label={tr('Skills')}>
              {me.skills.map((s) => (
                <li key={s} className="rounded-md border border-line bg-ink-800/50 px-2 py-0.5 text-xs text-ink-300">
                  {s}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </ProfileCover>
  );
}

// ── Appearance: theme and language, saved on this device ──

const THEMES: { id: ThemePref; label: string; show: Theme[] }[] = [
  { id: 'system', label: 'Match my device', show: ['dark', 'light'] },
  { id: 'dark', label: 'Dark', show: ['dark'] },
  { id: 'light', label: 'Light', show: ['light'] },
  { id: 'contrast', label: 'High contrast', show: ['contrast'] },
];
const LANGUAGES: { id: Lang; name: string; note: string }[] = [
  { id: 'en', name: 'English', note: 'English' },
  { id: 'hi', name: 'हिन्दी', note: 'Hindi' },
];

// A tiny page painted with that theme's own colours.
function ThemePreview({ show }: { show: Theme[] }) {
  return (
    <span aria-hidden="true" className="flex h-20 w-full overflow-hidden rounded-lg border border-line">
      {show.map((theme) => (
        <span key={theme} data-theme={theme} className="flex min-w-0 flex-1 gap-1.5 bg-ink-950 p-2">
          <span className="w-1/4 rounded bg-ink-800" />
          <span className="flex flex-1 flex-col gap-1.5">
            <span className="h-1.5 w-2/3 rounded-full bg-ink-100" />
            <span className="h-1.5 w-full rounded-full bg-ink-500" />
            <span className="mt-auto h-3 w-1/2 rounded bg-accent" />
          </span>
        </span>
      ))}
    </span>
  );
}

const optionCls = (on: boolean) =>
  cn(
    'relative cursor-pointer rounded-xl border p-3 transition-colors duration-fast has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent',
    on ? 'border-accent bg-accent/[0.08]' : 'border-line bg-ink-800/30 hover:border-line-strong',
  );

function Appearance() {
  const tr = useT();
  const lang = useLang();
  const router = useRouter();
  const [theme, setTheme] = useState<ThemePref | null>(null);
  useEffect(() => setTheme(parseTheme(document.cookie.match(new RegExp(`(?:^|; )${THEME_COOKIE}=([^;]*)`))?.[1])), []);
  const pickLang = (l: Lang) => {
    if (l === lang) return;
    saveLang(l);
    document.documentElement.lang = l;
    router.refresh();
  };
  return (
    <Panel icon={Palette} title={tr('Appearance')} description={tr('Saved on this device.')}>
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-ink-100">{tr('Theme')}</legend>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {THEMES.map((x) => (
            <label key={x.id} className={optionCls(theme === x.id)}>
              <input
                type="radio"
                name="settings-theme"
                className="sr-only"
                checked={theme === x.id}
                onChange={() => {
                  setTheme(x.id);
                  applyTheme(x.id);
                }}
              />
              <ThemePreview show={x.show} />
              <span className="mt-2.5 flex items-center justify-between gap-2 text-sm text-ink-100">
                {tr(x.label)}
                {theme === x.id && <Check className="size-4 shrink-0 text-accent" aria-hidden="true" />}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-2 flex items-center gap-2 text-sm font-medium text-ink-100">
          <Languages className="size-4 text-ink-500" aria-hidden="true" />
          {tr('Language')}
        </legend>
        <div className="grid grid-cols-2 gap-3">
          {LANGUAGES.map((l) => (
            <label key={l.id} className={cn(optionCls(lang === l.id), 'flex items-center justify-between gap-2')}>
              <input type="radio" name="settings-lang" className="sr-only" checked={lang === l.id} onChange={() => pickLang(l.id)} />
              <span className="text-sm text-ink-100">
                <span lang={l.id}>{l.name}</span>
                {l.id !== lang && <span className="block text-xs text-ink-500">{tr(l.note)}</span>}
              </span>
              {lang === l.id && <Check className="size-4 shrink-0 text-accent" aria-hidden="true" />}
            </label>
          ))}
        </div>
      </fieldset>
    </Panel>
  );
}

// ── A row that says where something stands and opens the page that owns it ──

function Row({ href, icon: Icon, title, body, status }: { href: string; icon: LucideIcon; title: string; body?: string; status?: React.ReactNode }) {
  return (
    <li>
      <Link href={href} className="group flex items-center gap-3 rounded-xl border border-line bg-ink-800/30 px-3.5 py-3 transition-colors duration-fast hover:border-line-strong">
        <Icon className="size-4 shrink-0 text-ink-500" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-ink-100">{title}</span>
          {body && <span className="block text-xs text-ink-300">{body}</span>}
        </span>
        {status}
        <ChevronRight className="size-4 shrink-0 text-ink-500 transition-transform duration-fast group-hover:translate-x-0.5" aria-hidden="true" />
      </Link>
    </li>
  );
}

function SignInSection({ me }: { me: Me }) {
  const tr = useT();
  const [twoStep, setTwoStep] = useState<boolean | null>(null);
  useEffect(() => {
    if (me.isGuest) return;
    verifiedFactor().then(
      (f) => setTwoStep(Boolean(f)),
      () => setTwoStep(null),
    );
  }, [me.isGuest]);
  return (
    <Panel icon={ShieldCheck} title={tr('Sign-in and security')} description={me.isGuest ? tr('Save your account with an email and password first. Then you can change them here.') : tr('Your password, two-step sign-in and recent sign-ins.')}>
      {!me.isGuest && (
        <ul className="flex flex-col gap-2">
          <Row href="/reset-password" icon={KeyRound} title={tr('Change password')} />
          <Row href="/security" icon={ShieldCheck} title={tr('Two-step sign-in')} body={tr('Also asks for a code from your phone.')} status={twoStep === null ? null : <Badge tone={twoStep ? 'success' : 'warning'}>{twoStep ? tr('On') : tr('Off')}</Badge>} />
          <Row href="/security#signins-h" icon={MonitorSmartphone} title={tr('Recent sign-ins')} />
        </ul>
      )}
    </Panel>
  );
}

function NotificationsSection() {
  const tr = useT();
  const [prefs, setPrefs] = useState<NotificationPrefs | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    notificationsApi.prefs().then(setPrefs, (e) => setError(errorText(e)));
  }, []);
  async function setEmail(email: boolean) {
    if (!prefs) return;
    const before = prefs;
    setPrefs({ ...prefs, email });
    setError(null);
    try {
      setPrefs(await notificationsApi.setPrefs({ email, mutedKinds: prefs.mutedKinds }));
    } catch (e) {
      setPrefs(before);
      setError(errorText(e));
    }
  }
  const muted = prefs?.mutedKinds.length ?? 0;
  return (
    <Panel icon={Bell} title={tr('Notifications')} description={tr('What reaches you, and where.')}>
      <FormError message={tr(error)} />
      {!prefs && !error && <Skeleton className="h-24 rounded-xl" />}
      {prefs && (
        <>
          <Switch
            label={
              <span className="flex items-center gap-2">
                <Mail className="size-4 shrink-0 text-ink-500" aria-hidden="true" />
                {tr('Also send them by email')}
              </span>
            }
            description={!prefs.emailAvailable ? tr('Needs an account with an email address (and email set up on the server).') : undefined}
            checked={prefs.email && prefs.emailAvailable}
            disabled={!prefs.emailAvailable}
            onCheckedChange={(v) => void setEmail(v)}
          />
          <ul>
            <Row href="/notifications" icon={Bell} title={tr('Push and what to notify me about')} body={muted ? tr('{0} kinds are turned off.', muted) : tr('Every kind is on.')} />
          </ul>
        </>
      )}
    </Panel>
  );
}

function SafetySection() {
  const tr = useT();
  const [blocked, setBlocked] = useState<number | null>(null);
  useEffect(() => {
    trustApi.blocks().then(
      (r) => setBlocked(r.blocked.length),
      () => {},
    );
  }, []);
  return (
    <Panel icon={Ban} title={tr('Safety')} description={tr('People you have blocked cannot find you, book you or join your sessions.')}>
      <ul>
        <Row href="/safety" icon={Ban} title={tr('Blocked people')} status={blocked === null ? null : <Badge tone="neutral">{blocked}</Badge>} />
      </ul>
    </Panel>
  );
}

function SignOutSection({ me }: { me: Me }) {
  const tr = useT();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Panel icon={LogOut} title={tr('Log out')} description={me.isGuest ? tr('Logging out of a guest account loses it. Save your account first.') : tr('Signs you out here and, within an hour, on your other devices. Your sessions and settings stay.')}>
      <Button
        variant="secondary"
        className="self-start"
        loading={busy}
        onClick={() => {
          setBusy(true);
          void signOut(router).finally(() => setBusy(false));
        }}
      >
        <LogOut aria-hidden="true" />
        {tr('Log out')}
      </Button>
    </Panel>
  );
}

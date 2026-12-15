'use client';

import { ArrowRight, Bell, CalendarPlus, Check, Copy, LogOut, MoreHorizontal, Plus, Settings, Sparkles, Trash2, Users, Video } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useT } from '@/lib/i18n';
import { DisplayMenu } from './Display';
import { LogoMark, Wordmark } from './Logo';
import { Button } from './ui/Button';
import { Avatar, Badge, Card, CountBadge, DueBadge, Kbd, ProgressRing, Skeleton, StatTile } from './ui/Data';
import { Checkbox, Field, Input, OtpInput, PasswordInput, Select, Switch, Textarea } from './ui/Field';
import { Dropdown, DropdownContent, DropdownItem, DropdownLabel, DropdownSeparator, DropdownTrigger, Modal, ModalClose, ModalContent, ModalTrigger, Tooltip } from './ui/Overlay';
import { AiOrb } from './AiOrb';
import { InterviewClock, ScoreSummary } from './Interview';
import { TestIO } from './TestIO';
import { EmptyState, ErrorState, Illustration, PageHeader, Stepper, TabPanel, Tabs, type IllustrationKind } from './ui/States';

// /design-system: the whole visual language on one page, for review. Every token is read from
// the live CSS variables, so switching the theme (top right) shows that theme's real values.
// The examples here are demonstrations, not data.

const SECTIONS = [
  ['brand', 'Brand'],
  ['color', 'Colour'],
  ['type', 'Type'],
  ['space', 'Space, radius, depth'],
  ['motion', 'Motion'],
  ['buttons', 'Buttons'],
  ['forms', 'Forms'],
  ['data', 'Data display'],
  ['practice', 'Practice and scores'],
  ['overlays', 'Overlays'],
  ['states', 'States'],
] as const;

const COLORS: { group: string; items: [string, string, string][] }[] = [
  { group: 'Surfaces', items: [['ink-950', 'Canvas', 'The page'], ['ink-900', 'Surface', 'Cards, panels'], ['ink-800', 'Raised', 'Inputs, hovered rows'], ['overlay', 'Overlay', 'Menus, modals, ⌘K'], ['ink-700', 'Strong line', 'Dividers that must show']] },
  { group: 'Text', items: [['ink-100', 'Text 1', 'Headings, body'], ['ink-300', 'Text 2', 'Secondary'], ['ink-500', 'Text 3', 'Hints, labels']] },
  { group: 'Accent and people', items: [['mentor', 'Accent / mentor', 'Primary actions, focus, the mentor'], ['accent-hover', 'Accent hover', 'Pressed and hovered accent'], ['student', 'Student', 'The student: cursor, avatar, name']] },
  { group: 'Status', items: [['success', 'Success', 'Passed, saved, online'], ['amber-300', 'Warning', 'Due soon, reconnecting'], ['red-300', 'Danger', 'Failed, overdue, errors']] },
];

function useVar(name: string) {
  const [v, setV] = useState('');
  useEffect(() => {
    const read = () => {
      const raw = getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
      const hex = raw
        .split(/\s+/)
        .map((n) => Number(n).toString(16).padStart(2, '0'))
        .join('');
      setV(raw ? `#${hex.toUpperCase()}` : '');
    };
    read();
    const obs = new MutationObserver(read);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => obs.disconnect();
  }, [name]);
  return v;
}

function Swatch({ token, name, use }: { token: string; name: string; use: string }) {
  const t = useT();
  const hex = useVar(token);
  return (
    <div className="flex items-center gap-3 rounded-xl border border-line bg-ink-900/60 p-3">
      <span className="size-11 shrink-0 rounded-lg border border-line-strong" style={{ background: `rgb(var(--${token}))` }} />
      <span className="flex min-w-0 flex-col">
        <span className="text-sm font-medium">{t(name)}</span>
        <span className="truncate text-xs text-ink-500">{t(use)}</span>
        <code className="font-mono text-2xs text-ink-300">
          --{token} · {hex}
        </code>
      </span>
    </div>
  );
}

function Section({ id, title, intro, children }: { id: string; title: string; intro?: string; children: React.ReactNode }) {
  const t = useT();
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="grid scroll-mt-24 grid-cols-[minmax(0,1fr)] gap-6 border-t border-line pt-12 2xl:grid-cols-2 2xl:[&>*:not([data-half])]:col-span-full">
      <div className="flex max-w-2xl flex-col gap-1.5">
        <h2 id={`${id}-h`} className="text-2xl font-semibold tracking-heading">
          {t(title)}
        </h2>
        {intro && <p className="text-[15px] leading-relaxed text-ink-300">{t(intro)}</p>}
      </div>
      {children}
    </section>
  );
}

// Two share a row on very wide screens, unless one needs the full width.
function Demo({ label, children, className, wide }: { label: string; children: React.ReactNode; className?: string; wide?: boolean }) {
  const t = useT();
  return (
    <div data-half={wide ? undefined : ''} className="flex min-w-0 flex-col gap-3">
      <p className="text-2xs font-semibold uppercase tracking-[0.12em] text-ink-500">{t(label)}</p>
      <div className={`flex flex-1 flex-wrap items-center gap-3 rounded-2xl border border-line bg-ink-900/50 p-5 ${className ?? ''}`}>{children}</div>
    </div>
  );
}

export function DesignSystemPage() {
  const t = useT();
  const [tab, setTab] = useState('overview');
  const [pw, setPw] = useState('duet');
  const [email, setEmail] = useState('not-an-email');
  const [otpError, setOtpError] = useState(false);
  const [busy, setBusy] = useState(false);
  const soon = new Date(Date.now() + 5 * 3_600_000).toISOString();
  const later = new Date(Date.now() + 2 * 86_400_000 + 3_600_000).toISOString();
  const past = new Date(Date.now() - 86_400_000 - 3_600_000).toISOString();

  return (
    <div data-wide-page className="min-h-dvh">
      <header className="glass sticky top-0 z-sticky border-b border-line">
        <div className="flex h-14 items-center gap-4 px-4 sm:px-6 2xl:px-10">
          <Link href="/" className="rounded-lg">
            <Wordmark />
          </Link>
          <span className="hidden text-sm text-ink-500 sm:inline">/ {t('Design system')}</span>
          <div className="ml-auto">
            <DisplayMenu />
          </div>
        </div>
      </header>
      <div className="grid gap-10 px-4 py-10 sm:px-6 lg:grid-cols-[200px_minmax(0,1fr)] 2xl:px-10">
        <nav aria-label={t('Sections')} className="hidden lg:block">
          <ul className="sticky top-24 flex flex-col gap-0.5 text-sm">
            {SECTIONS.map(([id, label]) => (
              <li key={id}>
                <a href={`#${id}`} className="block rounded-lg px-3 py-1.5 text-ink-300 transition-colors duration-fast hover:bg-ink-800/60 hover:text-ink-100">
                  {t(label)}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <main id="main" tabIndex={-1} className="flex min-w-0 flex-col gap-12 outline-none">
          <PageHeader
            eyebrow={t('CodeDuet design system')}
            title={t('One visual language, everywhere')}
            description={t('Dark first, calm and focused, with one confident accent. Every colour, size and motion on this page comes from the tokens in tailwind.config.ts and globals.css. Switch the theme at the top right to see the light and high-contrast values.')}
            actions={
              <Button asChild variant="secondary">
                <Link href="/">
                  {t('Back to CodeDuet')}
                  <ArrowRight aria-hidden="true" />
                </Link>
              </Button>
            }
          />

          <Section id="brand" title="Brand" intro="The mark is two brackets facing each other: the mentor's violet and the student's cyan, with the shared cursor between them.">
            <div className="grid gap-4 sm:grid-cols-3">
              <Card className="grid h-40 place-items-center">
                <LogoMark size={72} />
              </Card>
              <Card className="grid h-40 place-items-center">
                <Wordmark className="scale-150" />
              </Card>
              <Card className="grid h-40 place-items-center bg-white">
                <span className="text-[#0E1016]">
                  <svg width="72" height="72" viewBox="0 0 32 32" fill="none" aria-hidden="true">
                    <path d="M12.5 8.5 5 16l7.5 7.5" stroke="#5B45E0" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M19.5 8.5 27 16l-7.5 7.5" stroke="#0B7285" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
                    <circle cx="16" cy="16" r="2.4" fill="#0E1016" />
                  </svg>
                </span>
              </Card>
            </div>
          </Section>

          <Section id="color" title="Colour" intro="One accent (electric violet). The mentor and student colours only ever say who someone is. Status colours always come with an icon and a word. Every text colour is at least 4.5:1 on every surface.">
            {COLORS.map((g) => (
              <div key={g.group} className="flex flex-col gap-3">
                <h3 className="text-sm font-medium text-ink-300">{t(g.group)}</h3>
                <div className="grid-fill gap-3 [--col:15rem]">
                  {g.items.map(([token, name, use]) => (
                    <Swatch key={token} token={token} name={name} use={use} />
                  ))}
                </div>
              </div>
            ))}
          </Section>

          <Section id="type" title="Type" intro="Geist for the interface and Geist Mono for code. Headings are tight; body text is 16px with a generous 1.6 line height.">
            <Card className="flex flex-col divide-y divide-line">
              {(
                [
                  ['Display · 64', 'text-display font-semibold', 'Code together'],
                  ['H1 · 48', 'text-5xl font-semibold tracking-display', 'One mentor, one student'],
                  ['H2 · 30', 'text-3xl font-semibold tracking-heading', 'Your sessions this week'],
                  ['H3 · 20', 'text-xl font-semibold tracking-heading', 'Homework due soon'],
                  ['Body · 16', 'text-base leading-relaxed text-ink-300', 'Share a link, open the editor and talk it through. The code, the call and the chat stay in one place.'],
                  ['Small · 14', 'text-sm text-ink-300', 'Saved two minutes ago'],
                  ['Label · 13', 'text-[13px] font-medium', 'Session title'],
                  ['Mono · 14', 'font-mono text-sm text-ink-100', 'const seen = new Map();'],
                ] as const
              ).map(([label, cls, sample]) => (
                <div key={label} className="flex flex-col gap-1 px-5 py-4 sm:flex-row sm:items-baseline sm:gap-6">
                  <span className="w-28 shrink-0 font-mono text-2xs text-ink-500">{label}</span>
                  <span className={`min-w-0 ${cls}`}>{t(sample)}</span>
                </div>
              ))}
            </Card>
          </Section>

          <Section id="space" title="Space, radius, depth" intro="An 8px grid. Corners of 8, 12 and 16px. Depth comes from thin lines and an inner highlight; only floating layers cast a shadow.">
            <div className="grid gap-4 lg:grid-cols-3">
              <Card className="flex flex-col gap-3 p-5">
                <p className="text-sm font-medium">{t('Spacing (8px grid)')}</p>
                {[4, 8, 16, 24, 32, 48].map((n) => (
                  <div key={n} className="flex items-center gap-3">
                    <span className="w-8 font-mono text-2xs text-ink-500">{n}</span>
                    <span className="h-2.5 rounded-sm bg-accent/70" style={{ width: n * 3 }} />
                  </div>
                ))}
              </Card>
              <Card className="flex flex-col gap-3 p-5">
                <p className="text-sm font-medium">{t('Radius')}</p>
                <div className="flex gap-3">
                  {[
                    ['8', 'rounded-lg'],
                    ['12', 'rounded-xl'],
                    ['16', 'rounded-2xl'],
                    ['full', 'rounded-full'],
                  ].map(([n, cls]) => (
                    <span key={n} className="flex flex-col items-center gap-1.5">
                      <span className={`size-14 border border-line-strong bg-ink-800 ${cls}`} />
                      <span className="font-mono text-2xs text-ink-500">{n}</span>
                    </span>
                  ))}
                </div>
              </Card>
              <Card className="flex flex-col gap-3 p-5">
                <p className="text-sm font-medium">{t('Depth')}</p>
                <div className="grid grid-cols-3 gap-3 text-center text-2xs text-ink-500">
                  <span className="flex flex-col gap-1.5">
                    <span className="h-14 rounded-xl border border-line bg-ink-900 shadow-highlight" />
                    {t('Line')}
                  </span>
                  <span className="flex flex-col gap-1.5">
                    <span className="h-14 rounded-xl bg-overlay shadow-float" />
                    {t('Float')}
                  </span>
                  <span className="flex flex-col gap-1.5">
                    <span className="h-14 rounded-xl border border-line bg-ink-900 shadow-glow" />
                    {t('Glow')}
                  </span>
                </div>
              </Card>
            </div>
          </Section>

          <Section id="motion" title="Motion" intro="150ms for hover and press, 220ms for menus and tabs, 320ms for panels, 400ms for pages, all easing out. Only transform and opacity move. With reduced motion, everything becomes a quick fade.">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {(
                [
                  ['fast · 150ms', 'duration-fast'],
                  ['base · 220ms', 'duration-base'],
                  ['slow · 320ms', 'duration-slow'],
                  ['page · 400ms', 'duration-page'],
                ] as const
              ).map(([label, d]) => (
                <Card key={label} spotlight className="group flex flex-col gap-4 p-5">
                  <span className="font-mono text-2xs text-ink-500">{label}</span>
                  <span className="relative h-2 rounded-full bg-ink-800">
                    <span className={`absolute left-0 top-1/2 size-4 -translate-y-1/2 rounded-full bg-accent shadow-glow-sm transition-transform ease-out ${d} group-hover:translate-x-[calc(100%*8)]`} />
                  </span>
                  <span className="text-xs text-ink-300">{t('Hover the card')}</span>
                </Card>
              ))}
            </div>
          </Section>

          <Section id="buttons" title="Buttons" intro="One primary action per area. Buttons say what they do. Loading keeps the button's width.">
            <Demo label="Variants">
              <Button>
                <Plus aria-hidden="true" />
                {t('Start session')}
              </Button>
              <Button variant="secondary">
                <Copy aria-hidden="true" />
                {t('Copy invite link')}
              </Button>
              <Button variant="outline">{t('Book a mentor')}</Button>
              <Button variant="ghost">{t('Not now')}</Button>
              <Button variant="danger">
                <Trash2 aria-hidden="true" />
                {t('Delete snippet')}
              </Button>
              <Button variant="link">{t('View all sessions')}</Button>
            </Demo>
            <Demo label="Sizes and states">
              <Button size="sm">{t('Small')}</Button>
              <Button>{t('Medium')}</Button>
              <Button size="lg">{t('Large')}</Button>
              <Button
                loading={busy}
                onClick={() => {
                  setBusy(true);
                  setTimeout(() => {
                    setBusy(false);
                    toast.success(t('Session created'), { description: t('The invite link is copied.') });
                  }, 1400);
                }}
              >
                {t('Create session')}
              </Button>
              <Button disabled>{t('Disabled')}</Button>
              <Tooltip content={t('Start a call')} shortcut="C">
                <Button size="icon" variant="secondary" aria-label={t('Start a call')}>
                  <Video aria-hidden="true" />
                </Button>
              </Tooltip>
              <Button className="border-beam" variant="secondary">
                <Sparkles aria-hidden="true" />
                {t('With a border beam')}
              </Button>
            </Demo>
          </Section>

          <Section id="forms" title="Forms" intro="Labels are always visible. Errors say what to do, sit under the field, and never clear what was typed.">
            <div className="grid gap-4 lg:grid-cols-2">
              <Card className="flex min-w-0 flex-col gap-5 p-4 sm:p-6">
                <Field label={t('Session title')} hint={t('Shown to your student in the invite.')}>
                  <Input placeholder={t('Two pointers, part 2')} />
                </Field>
                <Field label={t('Email')} error={/^\S+@\S+\.\S+$/.test(email) ? null : t('Enter an email like name@example.com')}>
                  <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                </Field>
                <Field label={t('Password')}>
                  <PasswordInput meter value={pw} onChange={(e) => setPw(e.target.value)} />
                </Field>
                <Field label={t('Language')}>
                  <Select defaultValue="python">
                    <option value="python">Python</option>
                    <option value="javascript">JavaScript</option>
                  </Select>
                </Field>
                <Field label={t('Notes')} optional>
                  <Textarea placeholder={t('What do you want to work on?')} />
                </Field>
                <Field label={t('Disabled field')}>
                  <Input disabled value={t('Read only')} />
                </Field>
              </Card>
              <Card className="flex min-w-0 flex-col gap-6 p-4 sm:p-6">
                <Checkbox label={t('Email me a reminder')} description={t('Ten minutes before each session.')} defaultChecked />
                <Checkbox label={t('Disabled option')} disabled />
                <Switch label={t('Push notifications')} description={t('On this device only.')} defaultChecked />
                <Switch label={t('Captions')} />
                <div className="flex flex-col gap-2">
                  <p className="text-[13px] font-medium">{t('Six-digit code (try a wrong one: 000000)')}</p>
                  <OtpInput
                    autoFocus={false}
                    label={t('Code from your authenticator app')}
                    error={otpError}
                    onComplete={(code) => {
                      setOtpError(code === '000000');
                      if (code === '000000') setTimeout(() => setOtpError(false), 400);
                      else toast.success(t('Code accepted'));
                    }}
                  />
                </div>
                <div className="mt-auto flex flex-col gap-4 border-t border-line pt-6">
                  <p className="text-[13px] font-medium">{t('Stepper')}</p>
                  <Stepper steps={[t('Scan the QR code'), t('Enter the code'), t('Save backup codes')]} current={1} />
                </div>
              </Card>
            </div>
          </Section>

          <Section id="data" title="Data display" intro="Numbers count up once, sparklines show a trend in one colour, and every status has an icon and a word.">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatTile label={t('Sessions this month')} value={12} trend={[2, 3, 2, 4, 3, 5, 4, 6]} trendLabel={t('Sessions per week, rising')} icon={Users} />
              <StatTile label={t('Hours coding together')} value={18.5} decimals={1} suffix={t('h')} trend={[1, 2, 2, 3, 2.5, 4, 3.5, 4]} trendLabel={t('Hours per week')} icon={Video} />
              <StatTile label={t('Homework passed')} value={9} suffix={t('of 11')} icon={Check} hint={t('Two to review')} />
              <StatTile label={t('Day streak')} value={6} icon={Sparkles} hint={t('Best: 14 days')} />
            </div>
            <Demo label="Badges and status">
              <Badge>{t('Draft')}</Badge>
              <Badge tone="accent">{t('Mentor')}</Badge>
              <Badge tone="student">{t('Student')}</Badge>
              <Badge tone="success" icon={Check}>
                {t('Passed')}
              </Badge>
              <DueBadge due={later} />
              <DueBadge due={soon} />
              <DueBadge due={past} />
              <span className="flex items-center gap-2 text-sm text-ink-300">
                {t('Unread')} <CountBadge count={3} label={t('3 unread')} />
              </span>
            </Demo>
            <Demo label="Avatars: initials, presence, speaking">
              <Avatar name="Meera Iyer" role="mentor" presence="online" size={44} />
              <Avatar name="Aarav Sharma" role="student" presence="away" size={44} />
              <Avatar name="Kabir" presence="offline" size={44} />
              <Avatar name="Meera Iyer" role="mentor" speaking size={44} />
              <span className="flex -space-x-2">
                {['Ira Das', 'Dev Rao', 'Sana Ali'].map((n) => (
                  <Avatar key={n} name={n} size={32} className="rounded-full ring-2 ring-ink-950" />
                ))}
              </span>
            </Demo>
            <Demo label="Progress rings and keys">
              <ProgressRing value={8} max={10} label={t('8 of 10 tests passed')}>
                <span className="text-lg font-semibold tabular-nums">8/10</span>
              </ProgressRing>
              <ProgressRing value={6} max={10} label={t('6 of 10 tests passed')}>
                <span className="text-lg font-semibold tabular-nums">6/10</span>
              </ProgressRing>
              <ProgressRing value={3} max={10} label={t('3 of 10 tests passed')}>
                <span className="text-lg font-semibold tabular-nums">3/10</span>
              </ProgressRing>
              <span className="flex items-center gap-1.5 text-sm text-ink-300">
                <Kbd>⌘</Kbd>
                <Kbd>K</Kbd> {t('to search')} · <Kbd>?</Kbd> {t('for shortcuts')}
              </span>
            </Demo>
            <Demo label="Skeletons (loading)" className="flex-col items-stretch">
              <div className="flex items-center gap-3">
                <Skeleton className="size-10 rounded-full" />
                <div className="flex flex-1 flex-col gap-2">
                  <Skeleton className="w-1/3" />
                  <Skeleton className="h-3 w-2/3" />
                </div>
              </div>
              <Skeleton className="h-24 rounded-2xl" />
            </Demo>
          </Section>

          <Section id="practice" title="Practice and scores" intro="The AI interviewer is a calm violet orb that breathes only while it is thinking; the words beside it say what is happening. Mentor and AI interviews share one clock and one report.">
            <Demo label="AI orb: resting, thinking">
              <AiOrb size={56} />
              <AiOrb size={56} thinking />
              <span className="flex items-center gap-3 text-sm text-ink-300">
                <AiOrb size={28} thinking /> {t('Writing your question…')}
              </span>
            </Demo>
            <Demo label="Interview clock">
              <InterviewClock start={past} minutes={30} end={new Date(Date.parse(past) + 21 * 60_000 + 40_000).toISOString()} />
              <InterviewClock start={new Date(Date.now() - 4 * 60_000).toISOString()} minutes={20} />
            </Demo>
            <Demo wide label="Test results" className="flex-col items-stretch">
              <TestIO name={t('Test {0}', 1)} input="3" expected="3" actual="3" state="pass" />
              <TestIO name={t('Test {0}', 2)} input="5" expected="8" actual="5" state="fail" />
            </Demo>
            <Card className="p-5">
              <ScoreSummary
                scores={{
                  problem_solving: { score: 4, note: t('Found the one-pass idea after the first hint.') },
                  communication: { score: 3, note: t('Clear, but skipped why it works.') },
                  code_quality: { score: 4, note: t('Readable names, no dead code.') },
                  edge_cases: { score: 2, note: t('Missed the empty list.') },
                }}
                recommendation="lean_yes"
                feedback={t('A good start. Say the invariant out loud, then test the smallest inputs first.')}
              />
            </Card>
          </Section>

          <Section id="overlays" title="Overlays" intro="Menus, modals, sheets, tooltips and toasts. Focus moves in and comes back; Escape always closes.">
            <Demo wide label="Try them">
              <Modal>
                <ModalTrigger asChild>
                  <Button variant="secondary">{t('Open a modal')}</Button>
                </ModalTrigger>
                <ModalContent title={t('Schedule a session')} description={t('Pick a time; your student gets an invite and a reminder.')}>
                  <Field label={t('Session title')}>
                    <Input placeholder={t('Graphs: BFS and DFS')} />
                  </Field>
                  <div className="flex justify-end gap-2 pt-2">
                    <ModalClose asChild>
                      <Button variant="ghost">{t('Cancel')}</Button>
                    </ModalClose>
                    <ModalClose asChild>
                      <Button onClick={() => toast.success(t('Session scheduled'), { description: t('Aarav gets an invite now and a reminder 10 minutes before.') })}>
                        <CalendarPlus aria-hidden="true" />
                        {t('Schedule')}
                      </Button>
                    </ModalClose>
                  </div>
                </ModalContent>
              </Modal>
              <Modal>
                <ModalTrigger asChild>
                  <Button variant="secondary">{t('Open a bottom sheet')}</Button>
                </ModalTrigger>
                <ModalContent sheet title={t('Install CodeDuet')} description={t('Open it from your home screen, like an app, and get session reminders.')}>
                  <div className="flex justify-end gap-2">
                    <ModalClose asChild>
                      <Button variant="ghost">{t('Not now')}</Button>
                    </ModalClose>
                    <ModalClose asChild>
                      <Button>{t('Install')}</Button>
                    </ModalClose>
                  </div>
                </ModalContent>
              </Modal>
              <Dropdown>
                <DropdownTrigger asChild>
                  <Button variant="secondary" size="icon" aria-label={t('More actions')}>
                    <MoreHorizontal aria-hidden="true" />
                  </Button>
                </DropdownTrigger>
                <DropdownContent>
                  <DropdownLabel>{t('Session')}</DropdownLabel>
                  <DropdownItem icon={<Copy />} shortcut="⌘C">
                    {t('Copy invite link')}
                  </DropdownItem>
                  <DropdownItem icon={<Bell />}>{t('Remind me')}</DropdownItem>
                  <DropdownItem icon={<Settings />}>{t('Settings')}</DropdownItem>
                  <DropdownSeparator />
                  <DropdownItem icon={<LogOut />} danger>
                    {t('End session')}
                  </DropdownItem>
                </DropdownContent>
              </Dropdown>
              <Button variant="secondary" onClick={() => toast.success(t('Snippet saved'), { description: t('Find it in Snippets.') })}>
                {t('Success toast')}
              </Button>
              <Button variant="secondary" onClick={() => toast.error(t('Couldn’t send that message'), { description: t('You’re offline. It sends when you’re back.') })}>
                {t('Error toast')}
              </Button>
              <Button variant="secondary" onClick={() => toast(t('Snippet deleted'), { action: { label: t('Undo'), onClick: () => toast.success(t('Snippet restored')) } })}>
                {t('Toast with undo')}
              </Button>
            </Demo>
          </Section>

          <Section id="states" title="States" intro="Every list has an empty state with one clear action, every request has an error state with a retry, and tabs slide.">
            <Tabs
              label={t('Example tabs')}
              value={tab}
              onValueChange={setTab}
              tabs={[
                { id: 'overview', label: t('Overview') },
                { id: 'submissions', label: t('Submissions'), count: 4 },
                { id: 'settings', label: t('Settings') },
              ]}
            >
              <TabPanel value="overview" className="text-sm text-ink-300">
                {t('The indicator slides to the tab you pick.')}
              </TabPanel>
              <TabPanel value="submissions" className="text-sm text-ink-300">
                {t('Four submissions to review.')}
              </TabPanel>
              <TabPanel value="settings" className="text-sm text-ink-300">
                {t('Settings for this homework.')}
              </TabPanel>
            </Tabs>
            <div className="grid gap-4 lg:grid-cols-2">
              <EmptyState kind="homework" title={t('No homework yet. Enjoy the free time')} body={t('When your mentor sets a problem, it shows up here with its due date.')} action={<Button variant="secondary">{t('Find a mentor')}</Button>} />
              <ErrorState onRetry={() => toast(t('Trying again…'))} />
            </div>
            <div className="row-fill gap-3 [--col:6.5rem]">
              {(['code', 'search', 'calendar', 'chat', 'bell', 'homework', 'people', 'trophy', 'shield', 'book', 'lost', 'error', 'offline'] as IllustrationKind[]).map((k) => (
                <Card key={k} className="grid place-items-center py-2">
                  <Illustration kind={k} className="h-20 w-28" />
                  <span className="pb-2 font-mono text-2xs text-ink-500">{k}</span>
                </Card>
              ))}
            </div>
          </Section>
        </main>
      </div>
    </div>
  );
}

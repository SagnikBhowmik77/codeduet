'use client';

import { CheckCircle2, Circle, Clock, Eye, IdCard, ListChecks, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, platformApi, type AvailabilityWindow, type Me, type MentorCard } from '@/lib/api';
import { FormError } from './AuthShell';
import { clock, MentorTile, WEEKDAYS } from './Mentors';
import { errorText, PageShell } from './Progress';
import { useT } from '@/lib/i18n';
import { Button, cn } from './ui/Button';
import { Card, Skeleton } from './ui/Data';
import { Field, Input, Select, Switch, TagInput, Textarea } from './ui/Field';
import { Panel } from './ui/Panel';
import { PageHeader } from './ui/States';

// Step 9J (redesigned in phase 6): a mentor's own page settings, in cards: the card students see
// (with a live preview beside it), whether to be listed, and weekly hours drawn as a week.

const STEPS = Array.from({ length: 97 }, (_, i) => i * 15); // 00:00 … 24:00 in 15-minute steps
const SHORT_DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
// Browsers list some zones under an older name (Chrome: Asia/Calcutta for Asia/Kolkata), so the
// saved zone is added if the list lacks it; otherwise the select would show the first zone.
const zones = (current: string): string[] => {
  let all: string[] = ['UTC'];
  try {
    all = Intl.supportedValuesOf('timeZone');
  } catch {
    // older browsers
  }
  return all.includes(current) ? all : [current, ...all];
};

type Stats = Pick<MentorCard, 'ratingAvg' | 'ratingCount' | 'sessions' | 'availableDays'>;

export function MentorSettings() {
  const tr = useT();
  const [me, setMe] = useState<Me | null>(null);
  const [stats, setStats] = useState<Stats>({ ratingAvg: null, ratingCount: 0, sessions: 0, availableDays: [] });
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ user: Me }>('/api/me').then(
      (r) => {
        setMe(r.user);
        // Your own page is always visible to you, listed or not: its numbers feed the preview.
        if (r.user.role === 'mentor') platformApi.mentor(r.user.id).then((m) => setStats(m), () => {});
      },
      (e) => setError(errorText(e)),
    );
  }, []);

  return (
    <PageShell>
      <PageHeader
        eyebrow={tr('People')}
        title={tr('Your mentor page')}
        description={tr('What students see when they look for a mentor, and the hours they can book.')}
        actions={
          me?.role === 'mentor' ? (
            <Button asChild variant="secondary">
              <Link href={`/mentors/${me.id}`}>
                <Eye aria-hidden="true" />
                {tr('See your page')}
              </Link>
            </Button>
          ) : null
        }
      />
      <FormError message={tr(error)} />
      {!me && !error && <Skeleton className="h-96 rounded-2xl" />}
      {me && me.role !== 'mentor' && <p className="text-sm text-ink-300">{tr('This page is for mentors.')}</p>}
      {me?.role === 'mentor' && (
        <>
          <CardForm me={me} stats={stats} onSaved={setMe} />
          <HoursForm timezone={me.timezone} onSaved={(days) => setStats((s) => ({ ...s, availableDays: days }))} />
        </>
      )}
    </PageShell>
  );
}

function CardForm({ me, stats, onSaved }: { me: Me; stats: Stats; onSaved: (m: Me) => void }) {
  const tr = useT();
  const [headline, setHeadline] = useState(me.headline);
  const [bio, setBio] = useState(me.bio);
  const [skills, setSkills] = useState<string[]>(me.skills);
  const [languages, setLanguages] = useState<string[]>(me.spokenLanguages);
  const [years, setYears] = useState(me.yearsExperience === null ? '' : String(me.yearsExperience));
  // A new mentor starts with the browser's own zone.
  const [timezone, setTimezone] = useState(me.timezone === 'UTC' ? Intl.DateTimeFormat().resolvedOptions().timeZone : me.timezone);
  const [listed, setListed] = useState(me.listed);
  const [state, setState] = useState<{ kind: 'idle' | 'busy' | 'saved' } | { kind: 'error'; message: string }>({ kind: 'idle' });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setState({ kind: 'busy' });
    try {
      const user = await platformApi.saveProfile({
        headline: headline.trim(),
        bio: bio.trim(),
        skills: skills.slice(0, 15),
        spokenLanguages: languages.slice(0, 8),
        yearsExperience: years === '' ? null : Math.max(0, Math.min(60, Math.round(Number(years)))),
        timezone,
        listed,
      });
      onSaved(user);
      setState({ kind: 'saved' });
    } catch (err) {
      setState({ kind: 'error', message: errorText(err) });
    }
  }

  const preview: MentorCard = {
    id: me.id,
    fullName: me.fullName,
    avatarUrl: me.avatarUrl,
    headline: headline.trim(),
    bio: bio.trim(),
    skills,
    spokenLanguages: languages,
    yearsExperience: years === '' ? null : Number(years),
    timezone,
    ...stats,
  };
  const ready: [boolean, string][] = [
    [headline.trim().length > 0, 'A headline that says what you teach'],
    [bio.trim().length >= 80, 'A few sentences about how you work'],
    [skills.length >= 3, 'At least three skills'],
    [languages.length > 0, 'The languages you speak'],
    [stats.availableDays.length > 0, 'Weekly hours students can book'],
    [listed, 'Listed in “Find a mentor”'],
  ];

  return (
    <form onSubmit={save} className="grid gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <Panel title={tr('Your card')} description={tr('Students see this in “Find a mentor” and on your page.')} icon={IdCard}>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label={tr('Headline')} className="md:col-span-2">
            <Input value={headline} onChange={(e) => setHeadline(e.target.value)} maxLength={120} placeholder={tr('DSA coach, ex-interviewer at a product company')} />
          </Field>
          <Field label={tr('About you')} hint={`${bio.length}/500`} className="md:col-span-2">
            <Textarea value={bio} onChange={(e) => setBio(e.target.value)} maxLength={500} rows={4} />
          </Field>
          <Field label={tr('Skills')} hint={tr('Press Enter or a comma after each one.')}>
            <TagInput value={skills} onChange={setSkills} max={15} placeholder={tr('Python, Graphs, System design')} />
          </Field>
          <Field label={tr('Languages you speak')}>
            <TagInput value={languages} onChange={setLanguages} max={8} placeholder={tr('English, Hindi')} />
          </Field>
          <Field label={tr('Years of experience')}>
            <Input type="number" min={0} max={60} value={years} onChange={(e) => setYears(e.target.value)} />
          </Field>
          <Field label={tr('Time zone')} hint={tr('Your weekly hours are in this zone.')}>
            <Select value={timezone} onChange={(e) => setTimezone(e.target.value)}>
              {zones(timezone).map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="rounded-xl border border-line bg-ink-800/40 p-4">
          <Switch
            checked={listed}
            onCheckedChange={setListed}
            disabled={me.isGuest}
            label={tr('List me in “Find a mentor” so students can find and book me')}
            description={me.isGuest ? tr('Guests cannot be listed. Sign up to list yourself.') : tr('Turn it off any time; booked sessions stay.')}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
          <Button type="submit" loading={state.kind === 'busy'}>
            {state.kind === 'busy' ? tr('Saving…') : tr('Save')}
          </Button>
          <span aria-live="polite" className="text-sm">
            {state.kind === 'saved' && <span className="text-success">{tr('Saved.')}</span>}
            {state.kind === 'error' && <span className="text-red-300">{tr(state.message)}</span>}
          </span>
        </div>
      </Panel>
      <aside className="fill-col flex min-w-0 flex-col gap-3" aria-label={tr('Preview')}>
        <p className="text-xs font-medium uppercase tracking-[0.14em] text-ink-500">{tr('Preview')}</p>
        <MentorTile m={preview} preview />
        <p className={cn('text-[13px]', listed && me.listed ? 'text-ink-300' : 'text-amber-300')}>
          {listed === me.listed ? (listed ? tr('Listed: students can find and book you.') : tr('Not listed: only you can see your page.')) : listed ? tr('Save to list yourself.') : tr('Save to stop being listed.')}
        </p>
        <Panel title={tr('Is your page ready?')} description={tr('Students decide from these.')} icon={ListChecks} className="mt-3">
          <ul className="flex flex-col gap-2.5 text-sm">
            {ready.map(([done, label]) => (
              <li key={label} className="flex items-center gap-2.5">
                {done ? <CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden="true" /> : <Circle className="size-4 shrink-0 text-ink-500" aria-hidden="true" />}
                <span className={done ? 'text-ink-300' : 'text-ink-100'}>{tr(label)}</span>
                <span className="sr-only">{done ? tr('(done)') : tr('(to do)')}</span>
              </li>
            ))}
          </ul>
        </Panel>
      </aside>
    </form>
  );
}

// The week as seven tracks, 00:00 to 24:00, with the open hours filled in.
function WeekView({ windows }: { windows: AvailabilityWindow[] }) {
  const tr = useT();
  return (
    <figure className="flex h-full flex-col gap-1.5" aria-label={tr('Your week')}>
      {WEEKDAYS.map((d, i) => {
        const mine = windows.filter((w) => w.weekday === i && w.endMinute > w.startMinute);
        return (
          <div key={d} className="grid flex-1 grid-cols-[2rem_minmax(0,1fr)] items-center gap-2">
            <span className="text-xs text-ink-500">{tr(SHORT_DAYS[i])}</span>
            <span className="relative h-3 rounded-full bg-ink-800/70 lg:h-4">
              {mine.map((w, k) => (
                <span
                  key={k}
                  className="absolute inset-y-0 rounded-full bg-accent/70"
                  style={{ left: `${(w.startMinute / 1440) * 100}%`, width: `${((w.endMinute - w.startMinute) / 1440) * 100}%` }}
                />
              ))}
            </span>
          </div>
        );
      })}
      <figcaption className="grid grid-cols-[2rem_minmax(0,1fr)] gap-2 text-[11px] tabular-nums text-ink-500">
        <span />
        <span className="flex justify-between">
          <span>00:00</span>
          <span>12:00</span>
          <span>24:00</span>
        </span>
      </figcaption>
    </figure>
  );
}

function HoursForm({ timezone, onSaved }: { timezone: string; onSaved: (days: number[]) => void }) {
  const tr = useT();
  const [windows, setWindows] = useState<AvailabilityWindow[] | null>(null);
  const [state, setState] = useState<{ kind: 'idle' | 'busy' | 'saved' } | { kind: 'error'; message: string }>({ kind: 'idle' });
  useEffect(() => {
    platformApi.myAvailability().then(
      (r) => setWindows(r.windows),
      (e) => setState({ kind: 'error', message: errorText(e) }),
    );
  }, []);

  const change = (i: number, patch: Partial<AvailabilityWindow>) => setWindows((w) => (w ?? []).map((x, j) => (j === i ? { ...x, ...patch } : x)));
  async function save() {
    if (!windows) return;
    if (windows.some((w) => w.endMinute - w.startMinute < 30)) {
      setState({ kind: 'error', message: 'Each row must end at least 30 minutes after it starts.' });
      return;
    }
    setState({ kind: 'busy' });
    try {
      const saved = (await platformApi.setAvailability(windows)).windows;
      setWindows(saved);
      onSaved([...new Set(saved.map((w) => w.weekday))].sort());
      setState({ kind: 'saved' });
    } catch (err) {
      setState({ kind: 'error', message: errorText(err) });
    }
  }

  return (
    <Panel
      title={tr('Weekly hours')}
      description={tr('In {0} (save a different time zone above to change it). Students can ask for any start time inside these, every 30 minutes, at least 2 hours ahead.', timezone)}
      icon={Clock}
    >
      {windows === null && state.kind !== 'error' && <Skeleton className="h-32 rounded-xl" />}
      {windows && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <div className="flex flex-col gap-2">
            {windows.length === 0 && <p className="rounded-xl border border-dashed border-line-strong px-4 py-5 text-center text-sm text-ink-300">{tr('No hours yet. Add the times you are free each week.')}</p>}
            <ul className="flex flex-col gap-2">
              {windows.map((w, i) => (
                <li key={i} className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] items-center gap-2 max-sm:rounded-xl max-sm:border max-sm:border-line max-sm:p-2 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_auto_minmax(0,1fr)_auto]">
                  <Select value={w.weekday} onChange={(e) => change(i, { weekday: Number(e.target.value) })} aria-label={tr('Day')} className="max-sm:col-span-4">
                    {WEEKDAYS.map((d, k) => (
                      <option key={d} value={k}>
                        {tr(d)}
                      </option>
                    ))}
                  </Select>
                  <Select value={w.startMinute} onChange={(e) => change(i, { startMinute: Number(e.target.value) })} aria-label={tr('From')}>
                    {STEPS.slice(0, -1).map((m) => (
                      <option key={m} value={m}>
                        {clock(m)}
                      </option>
                    ))}
                  </Select>
                  <span className="text-xs text-ink-500">{tr('to')}</span>
                  <Select value={w.endMinute} onChange={(e) => change(i, { endMinute: Number(e.target.value) })} aria-label={tr('Until')}>
                    {STEPS.slice(1).map((m) => (
                      <option key={m} value={m}>
                        {m === 1440 ? '24:00' : clock(m)}
                      </option>
                    ))}
                  </Select>
                  <Button type="button" variant="ghost" size="icon-sm" onClick={() => setWindows((x) => (x ?? []).filter((_, j) => j !== i))} aria-label={tr('Remove these hours')}>
                    <Trash2 aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          </div>
          <Card className="bg-ink-800/30 p-4">
            <WeekView windows={windows} />
          </Card>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <Button
          type="button"
          variant="secondary"
          disabled={!windows || windows.length >= 28}
          onClick={() => setWindows((x) => [...(x ?? []), { weekday: 0, startMinute: 18 * 60, endMinute: 20 * 60 }])}
        >
          <Plus aria-hidden="true" />
          {tr('Add hours')}
        </Button>
        <Button type="button" onClick={() => void save()} disabled={!windows} loading={state.kind === 'busy'}>
          {state.kind === 'busy' ? tr('Saving…') : tr('Save hours')}
        </Button>
        <span aria-live="polite" className="text-sm">
          {state.kind === 'saved' && <span className="text-success">{tr('Saved.')}</span>}
          {state.kind === 'error' && <span className="text-red-300">{tr(state.message)}</span>}
        </span>
      </div>
    </Panel>
  );
}

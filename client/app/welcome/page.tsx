'use client';

import { ArrowRight, Bot, CalendarPlus, Check, Code2, PartyPopper, Search, Sparkles, UserRound, Users } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { AuthShell, FormError } from '@/components/AuthShell';
import { startTourNextVisit } from '@/components/Tour';
import { Button, cn } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Data';
import { Field, Input, Select, TagInput, Textarea } from '@/components/ui/Field';
import { api, platformApi, type ApiError, type Me } from '@/lib/api';
import { useT } from '@/lib/i18n';

// The welcome flow (redesign, phase 2), right after sign-up: hello, a short profile (saved to the
// real account through PATCH /api/me), then where to start. Every step can be skipped.

const SKILLS = ['Python', 'JavaScript', 'TypeScript', 'React', 'SQL', 'Data structures', 'Algorithms', 'System design'];
const LANGUAGES = ['English', 'Hindi', 'Bengali', 'Tamil', 'Telugu', 'Marathi'];

export default function WelcomePage() {
  const tr = useT();
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [step, setStep] = useState(0);

  useEffect(() => {
    let alive = true;
    api<{ user: Me }>('/api/me').then(
      ({ user }) => {
        if (!alive) return;
        // Guests join one session by name; there is nothing to set up.
        if (user.isGuest) router.replace('/dashboard');
        else setMe(user);
      },
      (err: ApiError) => {
        if (err?.status === 401) router.replace('/login?next=/welcome');
      },
    );
    return () => {
      alive = false;
    };
  }, [router]);

  function finish() {
    if (me) startTourNextVisit(me.id);
    router.replace('/dashboard');
  }

  if (!me) {
    return (
      <AuthShell icon={<Sparkles />} title={tr('Welcome to CodeDuet')} subtitle={tr('Getting your account ready…')}>
        <div className="flex flex-col gap-3" role="status" aria-label={tr('Loading…')}>
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="mt-3 h-11 w-full" />
        </div>
      </AuthShell>
    );
  }

  const first = me.fullName.split(' ')[0] || me.fullName;
  const mentor = me.role === 'mentor';
  const steps = [tr('Hello'), tr('Profile'), tr('Start')];
  const stepper = <Stepper steps={steps} current={step} />;

  if (step === 0) {
    const points = mentor
      ? [
          { icon: CalendarPlus, text: tr('Schedule sessions and send students an invite link.') },
          { icon: Code2, text: tr('Code with them live, with video, chat and a whiteboard.') },
          { icon: Users, text: tr('Set your hours so students can book you.') },
        ]
      : [
          { icon: Search, text: tr('Find a mentor and book a time that suits you.') },
          { icon: Code2, text: tr('Code with them live, with video, chat and a whiteboard.') },
          { icon: Bot, text: tr('Practise interviews with the AI interviewer any time.') },
        ];
    return (
      <AuthShell icon={<Sparkles />} title={tr('Welcome, {0}', first)} subtitle={tr(mentor ? "You're set up as a mentor. Two quick steps and you're in." : "You're set up as a student. Two quick steps and you're in.")}>
        <div className="flex flex-col gap-6">
          {stepper}
          <ul className="flex flex-col gap-3.5">
            {points.map((p) => (
              <li key={p.text} className="flex items-start gap-3 text-sm leading-relaxed text-ink-300">
                <span aria-hidden="true" className={cn('grid size-8 shrink-0 place-items-center rounded-lg border', mentor ? 'border-mentor/25 bg-mentor/10 text-mentor' : 'border-student/25 bg-student/10 text-student')}>
                  <p.icon className="size-4" />
                </span>
                <span className="pt-1">{p.text}</span>
              </li>
            ))}
          </ul>
          <div className="flex flex-col gap-2 sm:flex-row-reverse">
            <Button type="button" size="lg" className="sm:flex-1" onClick={() => setStep(1)}>
              {tr('Set up my profile')}
              <ArrowRight aria-hidden="true" />
            </Button>
            <Button type="button" size="lg" variant="ghost" onClick={finish}>
              {tr('Skip for now')}
            </Button>
          </div>
        </div>
      </AuthShell>
    );
  }

  if (step === 1) {
    return (
      <AuthShell icon={<UserRound />} title={tr(mentor ? 'Tell students about you' : 'Tell your mentor about you')} subtitle={tr(mentor ? 'This goes on your card in Find a mentor. You can change it any time.' : 'Your mentor sees this before your first session. You can change it any time.')}>
        <div className="flex flex-col gap-6">
          {stepper}
          <ProfileForm
            me={me}
            onSaved={(user) => {
              setMe(user);
              setStep(2);
            }}
            onSkip={() => setStep(2)}
          />
        </div>
      </AuthShell>
    );
  }

  const next = mentor
    ? [
        { href: '/mentor-profile', icon: CalendarPlus, title: tr('Set your hours'), body: tr('Choose when students can book you.') },
        { href: '/dashboard', icon: Code2, title: tr('Schedule a session'), body: tr('Make one and share the invite link.') },
      ]
    : [
        { href: '/mentors', icon: Search, title: tr('Find a mentor'), body: tr('See who is available and book a time.') },
        { href: '/practice', icon: Bot, title: tr('Practice interview'), body: tr('Warm up with the AI interviewer.') },
      ];
  return (
    <AuthShell icon={<PartyPopper />} title={tr("You're all set")} subtitle={tr('Here are good first steps. A short tour of your dashboard comes next.')}>
      <div className="flex flex-col gap-6">
        {stepper}
        <ul className="grid gap-3">
          {next.map((n) => (
            <li key={n.href}>
              <Link href={n.href} onClick={() => startTourNextVisit(me.id)} className="group flex items-center gap-3 rounded-xl border border-line-strong bg-ink-950/40 p-3.5 transition-colors duration-fast hover:border-accent/50 hover:bg-ink-900">
                <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg border border-accent/25 bg-accent/10 text-accent">
                  <n.icon className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-ink-100">{n.title}</span>
                  <span className="block text-[13px] text-ink-300">{n.body}</span>
                </span>
                <ArrowRight aria-hidden="true" className="size-4 text-ink-500 transition-transform duration-fast group-hover:translate-x-0.5 group-hover:text-ink-100" />
              </Link>
            </li>
          ))}
        </ul>
        <Button type="button" size="lg" className="w-full" onClick={finish}>
          {tr('Go to my dashboard')}
        </Button>
      </div>
    </AuthShell>
  );
}

function Stepper({ steps, current }: { steps: string[]; current: number }) {
  const tr = useT();
  return (
    <ol aria-label={tr('Setup steps')} className="flex items-center gap-2">
      {steps.map((s, i) => {
        const done = i < current;
        const here = i === current;
        return (
          <li key={s} aria-current={here ? 'step' : undefined} className="flex flex-1 flex-col gap-1.5">
            <span aria-hidden="true" className={cn('h-1 rounded-full transition-colors duration-base', done || here ? 'bg-accent' : 'bg-ink-800')} />
            <span className={cn('flex items-center gap-1 text-xs', here ? 'font-medium text-ink-100' : 'text-ink-500')}>
              {done && <Check aria-hidden="true" className="size-3 text-accent" />}
              <span className="sr-only">{done ? tr('Done:') : here ? tr('Current step:') : tr('Next:')}</span>
              {s}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function ProfileForm({ me, onSaved, onSkip }: { me: Me; onSaved: (me: Me) => void; onSkip: () => void }) {
  const tr = useT();
  const mentor = me.role === 'mentor';
  const detected = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', []);
  const zones = useMemo(() => {
    let all: string[] = [];
    try {
      all = Intl.supportedValuesOf('timeZone');
    } catch {
      all = ['UTC'];
    }
    return all.includes(detected) ? all : [detected, ...all];
  }, [detected]);
  const [bio, setBio] = useState(me.bio);
  const [skills, setSkills] = useState<string[]>(me.skills);
  const [headline, setHeadline] = useState(me.headline);
  const [years, setYears] = useState(me.yearsExperience === null ? '' : String(me.yearsExperience));
  const [languages, setLanguages] = useState<string[]>(me.spokenLanguages);
  const [timezone, setTimezone] = useState(me.timezone && me.timezone !== 'UTC' ? me.timezone : detected);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const yearsNumber = years.trim() === '' ? null : Number(years);
  const yearsError = yearsNumber !== null && (!Number.isInteger(yearsNumber) || yearsNumber < 0 || yearsNumber > 60) ? tr('Enter a whole number from 0 to 60.') : null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (yearsError) return;
    setBusy(true);
    setError(null);
    try {
      const user = await platformApi.saveProfile(mentor ? { bio, skills, headline, yearsExperience: yearsNumber, spokenLanguages: languages, timezone } : { bio, skills });
      onSaved(user);
    } catch (err) {
      const e = err as ApiError;
      const field = e.details && Object.entries(e.details)[0];
      setError(field ? `${field[0]}: ${field[1][0]}` : e.message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-5" noValidate>
      {mentor && (
        <Field label={tr('Headline')} hint={tr('One line, like "Backend engineer, 6 years in Python".')} optional>
          <Input value={headline} onChange={(e) => setHeadline(e.target.value)} maxLength={120} autoFocus />
        </Field>
      )}
      <Field label={tr(mentor ? 'About you' : 'What are you working on?')} hint={tr('{0} of 500 characters', String(bio.length))} optional>
        <Textarea value={bio} onChange={(e) => setBio(e.target.value)} maxLength={500} rows={3} placeholder={tr(mentor ? 'What you teach and how you like to run a session.' : 'For example: preparing for interviews, learning React.')} autoFocus={!mentor} />
      </Field>
      <Field label={tr(mentor ? 'Skills you teach' : 'Skills you want to build')} hint={tr('Press Enter after each one.')} optional>
        <TagInput value={skills} onChange={setSkills} max={15} maxLength={30} suggestions={SKILLS} placeholder={tr('Add a skill')} />
      </Field>
      {mentor && (
        <>
          <div className="grid gap-5 sm:grid-cols-[7rem_1fr]">
            <Field label={tr('Years')} error={yearsError} optional>
              <Input type="number" inputMode="numeric" min={0} max={60} value={years} onChange={(e) => setYears(e.target.value)} />
            </Field>
            <Field label={tr('Time zone')}>
              <Select value={timezone} onChange={(e) => setTimezone(e.target.value)}>
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z.replace(/_/g, ' ')}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label={tr('Languages you can teach in')} optional>
            <TagInput value={languages} onChange={setLanguages} max={8} maxLength={30} suggestions={LANGUAGES} placeholder={tr('Add a language')} />
          </Field>
        </>
      )}
      <FormError message={error} />
      <div className="flex flex-col gap-2 sm:flex-row-reverse">
        <Button type="submit" size="lg" loading={busy} className="sm:flex-1">
          {tr('Save and continue')}
        </Button>
        <Button type="button" size="lg" variant="ghost" onClick={onSkip}>
          {tr('Skip for now')}
        </Button>
      </div>
    </form>
  );
}

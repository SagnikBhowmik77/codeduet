'use client';

import { ArrowRight, CalendarPlus, ChevronDown, Code2, Link2, MessageSquareText, Play, Sparkles, Users } from 'lucide-react';
import Link from 'next/link';
import { Suspense, use, useEffect, useRef, useState } from 'react';
import { ApiStatus } from '@/components/ApiStatus';
import { DisplayMenu } from '@/components/Display';
import { LogoMark, Wordmark } from '@/components/Logo';
import { Button } from '@/components/ui/Button';
import { HeroFragments } from '../ui/AppBackground';
import { NumberTicker } from '@/components/ui/NumberTicker';
import { CONTACT_URL } from '@/lib/contact';
import { useT } from '@/lib/i18n';
import { BoardDemo, CallDemo, ChatDemo, EditorDemo, HintDemo, PracticeDemo, ReplayDemo, TestsDemo } from './Demos';
import { ScrollMotion } from './ScrollMotion';

// The landing page (redesign phase 1). Everything on it is real: the film in the hero was recorded
// from a live session between two accounts, the tiles show features that exist, and the numbers
// come from the database (GET /api/stats), shown only once they are big enough to mean something.

export type LandingStats = { sessionsHeld: number; minutesTogether: number; homeworkChecked: number; messages: number; mentors: number; liveNow: number } | null;

// A number is shown once it reaches this; until then the strip shows facts about the product.
const SHOW_FROM = 10;

// The numbers come as a promise so the page is sent without waiting for them.
type StatsPromise = Promise<LandingStats>;

export function Landing({ stats }: { stats: StatsPromise }) {
  return (
    <div data-wide-page className="relative overflow-x-clip">
      <ScrollMotion />
      <Spotlight />
      <Nav />
      <main id="main" tabIndex={-1} className="outline-none">
        <Hero stats={stats} />
        <TechStrip />
        <Features />
        <HowItWorks />
        <Numbers stats={stats} />
        <Faq />
        <Cta />
      </main>
      <Footer />
    </div>
  );
}

// A soft light that follows the pointer (mouse only, not with reduced motion).
function Spotlight() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!matchMedia('(pointer: fine)').matches || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let frame = 0;
    const move = (e: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        ref.current?.style.setProperty('--x', `${e.clientX}px`);
        ref.current?.style.setProperty('--y', `${e.clientY}px`);
        if (ref.current) ref.current.style.opacity = '1';
      });
    };
    addEventListener('pointermove', move, { passive: true });
    return () => {
      removeEventListener('pointermove', move);
      cancelAnimationFrame(frame);
    };
  }, []);
  return <div ref={ref} aria-hidden="true" className="pointer-events-none fixed inset-0 -z-[5] opacity-0 transition-opacity duration-page [background:radial-gradient(600px_circle_at_var(--x)_var(--y),rgb(var(--mentor)/0.07),transparent_45%)]" />;
}

function Nav() {
  const t = useT();
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(scrollY > 8);
    on();
    addEventListener('scroll', on, { passive: true });
    return () => removeEventListener('scroll', on);
  }, []);
  const links = [
    ['#features', t('Features')],
    ['#how', t('How it works')],
    ['#faq', t('FAQ')],
  ];
  return (
    <header className={`sticky top-0 z-sticky border-b transition-colors duration-base ${scrolled ? 'glass border-line' : 'border-transparent'}`}>
      <div className="flex h-16 items-center gap-6 px-5 sm:px-8 2xl:px-16">
        <Link href="/" className="rounded-lg" aria-label={t('CodeDuet home')}>
          <Wordmark />
        </Link>
        <nav aria-label={t('Sections')} className="hidden md:block">
          <ul className="flex gap-1 text-sm">
            {links.map(([href, label]) => (
              <li key={href}>
                <a href={href} className="rounded-lg px-3 py-2 text-ink-300 transition-colors duration-fast hover:text-ink-100">
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
          <DisplayMenu />
          <Button asChild variant="ghost" size="sm" className="hidden sm:inline-flex">
            <Link href="/login">{t('Log in')}</Link>
          </Button>
          <Button asChild size="sm">
            <Link href="/signup">{t('Get started')}</Link>
          </Button>
        </div>
      </div>
    </header>
  );
}

function LiveNow({ stats }: { stats: StatsPromise }) {
  const t = useT();
  const live = use(stats)?.liveNow ?? 0;
  if (live <= 0) return null;
  return (
    <span className="flex items-center gap-2 text-ink-300">
      <span className="relative flex size-2">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60" />
        <span className="relative inline-flex size-2 rounded-full bg-success" />
      </span>
      {t(live === 1 ? '{0} session live right now' : '{0} sessions live right now', live)}
    </span>
  );
}

function Hero({ stats }: { stats: StatsPromise }) {
  const t = useT();
  // The entrance is CSS, not JS: the headline paints before the scripts load, and the global
  // reduced-motion rule turns it off without the server and browser rendering differently.
  const lines = [
    [t('One mentor.'), ''],
    [t('One student.'), ''],
    [t('One screen.'), 'text-gradient'],
  ];
  return (
    <section aria-labelledby="hero-h" className="relative px-5 pb-20 pt-14 sm:px-8 sm:pt-20 lg:pb-28 2xl:px-16">
      <HeroFragments />
      <div className="relative mx-auto flex max-w-3xl flex-col items-center text-center">
        <a href="#features" className="group mb-7 inline-flex items-center gap-2 rounded-full border border-line-strong bg-ink-900/60 py-1 pl-1 pr-3 text-[13px] text-ink-300 backdrop-blur transition-colors duration-fast hover:text-ink-100">
          <span className="rounded-full bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent">{t('New')}</span>
          {t('AI practice interviews, homework with tests, and replays')}
          <ArrowRight aria-hidden="true" className="size-3.5 transition-transform duration-fast group-hover:translate-x-0.5" />
        </a>
        <h1 id="hero-h" className="text-[2.75rem] font-semibold leading-[1.02] tracking-display sm:text-6xl lg:text-display-lg">
          {lines.map(([text, cls], i) => (
            <span key={i} className={`block animate-hero-in ${cls}`} style={{ animationDelay: `${80 + i * 120}ms` }}>
              {text}
            </span>
          ))}
        </h1>
        {/* Rises without fading: this paragraph is the page's largest text, and a browser only
            counts it as painted (LCP) once it is visible, so it must not start transparent. */}
        <p className="mt-6 max-w-2xl animate-rise text-lg leading-relaxed text-ink-300 [animation-delay:450ms] sm:text-xl">
          {t('CodeDuet puts a live code editor, a video call and a chat in one private room, so a mentor and a student can write code together as if they shared a desk.')}
        </p>
        <div className="mt-9 flex animate-hero-in flex-wrap justify-center gap-3 [animation-delay:580ms]">
          <Button asChild size="lg" className="shadow-glow-sm">
            <Link href="/signup">
              {t('Start mentoring free')}
              <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
          <Button asChild size="lg" variant="secondary">
            <Link href="/login">
              <Link2 aria-hidden="true" />
              {t('I have an invite link')}
            </Link>
          </Button>
        </div>
        <p className="mt-5 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[13px] text-ink-500">
          <Suspense fallback={null}>
            <LiveNow stats={stats} />
          </Suspense>
          <span>{t('Runs in the browser')}</span>
          <span aria-hidden="true">·</span>
          <span>{t('Nothing to install')}</span>
          <span aria-hidden="true">·</span>
          <span>{t('Python and JavaScript')}</span>
        </p>
      </div>
      <Preview />
    </section>
  );
}

// The recorded session in a window frame, tilting a little toward the pointer, with real moments
// from the room floating around it. The poster shows first; the film loads once the page is idle
// and plays only while on screen. With reduced motion it waits for a press of Play.
function Preview() {
  const t = useT();
  const frame = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [paused, setPaused] = useState(true);
  const [reduce, setReduce] = useState(false);

  useEffect(() => {
    const r = matchMedia('(prefers-reduced-motion: reduce)').matches;
    setReduce(r);
    // Older Safari plays only the MP4.
    const type = document.createElement('video').canPlayType('video/webm; codecs="vp8"') ? 'webm' : 'mp4';
    const pick = () => setSrc(`/media/hero-room${innerWidth < 900 ? '-960' : ''}.${type}`);
    const idle = 'requestIdleCallback' in window ? requestIdleCallback(pick, { timeout: 2000 }) : (setTimeout(pick, 800) as unknown as number);
    return () => ('cancelIdleCallback' in window ? cancelIdleCallback(idle) : clearTimeout(idle));
  }, []);

  useEffect(() => {
    const v = video.current;
    if (!v || !src || reduce) return;
    const io = new IntersectionObserver(([e]) => (e.isIntersecting ? void v.play().catch(() => {}) : v.pause()), { threshold: 0.25 });
    io.observe(v);
    return () => io.disconnect();
  }, [src, reduce]);

  useEffect(() => {
    const el = frame.current;
    if (!el || !matchMedia('(pointer: fine)').matches || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5;
      const y = (e.clientY - r.top) / r.height - 0.5;
      el.style.setProperty('--rx', `${(-y * 5).toFixed(2)}deg`);
      el.style.setProperty('--ry', `${(x * 7).toFixed(2)}deg`);
    };
    const leave = () => {
      el.style.setProperty('--rx', '0deg');
      el.style.setProperty('--ry', '0deg');
    };
    el.parentElement?.addEventListener('pointermove', move);
    el.parentElement?.addEventListener('pointerleave', leave);
    return () => {
      el.parentElement?.removeEventListener('pointermove', move);
      el.parentElement?.removeEventListener('pointerleave', leave);
    };
  }, []);

  return (
    <div className="relative mx-auto mt-16 max-w-[min(64rem,78vw)] 2xl:max-w-[min(94rem,78vw)] [perspective:1800px] sm:mt-20">
      <div aria-hidden="true" className="absolute -inset-x-10 -top-10 bottom-0 -z-10 rounded-[40px] bg-[radial-gradient(60%_60%_at_50%_30%,rgb(var(--glow)/0.28),transparent_70%)] blur-2xl" />
      <div
        ref={frame}
        className="relative animate-frame-in rounded-2xl [animation-delay:500ms] border border-line-strong bg-ink-900/80 p-1.5 shadow-float transition-transform duration-slow ease-out [transform:rotateX(var(--rx,0deg))_rotateY(var(--ry,0deg))]"
      >
        <div className="flex items-center gap-2 px-3 py-2">
          <span aria-hidden="true" className="flex gap-1.5">
            <span className="size-2.5 rounded-full bg-ink-700" />
            <span className="size-2.5 rounded-full bg-ink-700" />
            <span className="size-2.5 rounded-full bg-ink-700" />
          </span>
          <span className="mx-auto flex items-center gap-2 rounded-md bg-ink-950/70 px-3 py-1 font-mono text-[11px] text-ink-500">
            <span className="size-1.5 rounded-full bg-success" aria-hidden="true" />
            codeduet · {t('Two Sum, the fast way')}
          </span>
          <span className="w-12" aria-hidden="true" />
        </div>
        <div className="relative overflow-hidden rounded-xl border border-line bg-ink-950">
          <video
            ref={video}
            className="block aspect-[1440/756] w-full"
            poster="/media/hero-room-poster.jpg"
            src={src ?? undefined}
            muted
            loop
            playsInline
            preload="none"
            onPlay={() => setPaused(false)}
            onPause={() => setPaused(true)}
            aria-label={t('A recorded CodeDuet session: the student types a Two Sum solution in Python, the mentor sees their cursor live, they chat, and the code runs and prints [0, 1].')}
          />
          {reduce && paused && src && (
            <button type="button" onClick={() => void video.current?.play()} className="absolute inset-0 grid place-items-center bg-ink-950/30 text-ink-100 transition-colors duration-fast hover:bg-ink-950/10">
              <span className="flex items-center gap-2 rounded-full bg-ink-950/80 px-4 py-2 text-sm font-medium">
                <Play aria-hidden="true" className="size-4 fill-current" />
                {t('Play the recording')}
              </span>
            </button>
          )}
        </div>
      </div>
      <Floating className="-left-24 top-[14%] hidden lg:flex xl:-left-28" delay={0.9} parallax={50}>
        <span className="grid size-7 place-items-center rounded-full bg-student text-[11px] font-semibold text-ink-950">AS</span>
        <span className="flex flex-col leading-tight">
          <span className="text-[13px] font-medium text-ink-100">{t('Aarav joined')}</span>
          <span className="text-[11px] text-ink-500">{t('Waiting room · let in by Meera')}</span>
        </span>
      </Floating>
      <Floating className="-right-20 top-[42%] hidden lg:flex xl:-right-28" delay={1.05} parallax={-40}>
        <span className="grid size-7 place-items-center rounded-full bg-success/15 text-success">
          <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m3.5 8.5 3 3 6-7" />
          </svg>
        </span>
        <span className="flex flex-col leading-tight">
          <span className="text-[13px] font-medium text-ink-100">{t('3 of 3 tests passed')}</span>
          <span className="text-[11px] text-ink-500">{t('Run in both browsers · 86 ms')}</span>
        </span>
      </Floating>
      <Floating className="-left-28 bottom-[10%] hidden xl:flex" delay={1.2} parallax={30}>
        <Sparkles aria-hidden="true" className="size-4 text-amber-300" />
        <span className="text-[13px] text-ink-100">{t('Hint 1 of 3: a nudge, never the answer')}</span>
      </Floating>
    </div>
  );
}

function Floating({ children, className, delay, parallax }: { children: React.ReactNode; className: string; delay: number; parallax: number }) {
  return (
    <div
      aria-hidden="true"
      data-parallax={parallax}
      style={{ animationDelay: `${delay}s` }}
      className={`glass absolute z-10 animate-pop-initems-center gap-2.5 rounded-2xl border border-line-strong px-3.5 py-2.5 shadow-float ${className}`}
    >
      {children}
    </div>
  );
}

const STACK = ['Monaco', 'Yjs', 'WebRTC', 'Socket.IO', 'Pyodide', 'Supabase', 'Postgres + pgvector', 'Gemini', 'Excalidraw', 'Next.js', 'Express'];

function TechStrip() {
  const t = useT();
  return (
    <section aria-labelledby="stack-h" className="border-y border-line bg-ink-900/30 py-8">
      <h2 id="stack-h" className="mb-5 text-center text-xs font-medium uppercase tracking-[0.14em] text-ink-500">
        {t('Built on tools developers already trust')}
      </h2>
      <div className="relative overflow-hidden [mask-image:linear-gradient(90deg,transparent,#000_12%,#000_88%,transparent)]">
        <ul className="flex w-max animate-marquee gap-12 motion-reduce:w-full motion-reduce:flex-wrap motion-reduce:justify-center motion-reduce:gap-x-8 motion-reduce:gap-y-3">
          {[...STACK, ...STACK].map((name, i) => (
            <li key={i} aria-hidden={i >= STACK.length ? true : undefined} className={`whitespace-nowrap font-mono text-sm text-ink-300 ${i >= STACK.length ? 'motion-reduce:hidden' : ''}`}>
              {name}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Tile({ title, body, children, className = '' }: { title: string; body: string; children: React.ReactNode; className?: string }) {
  return (
    <article
      data-reveal
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        e.currentTarget.style.setProperty('--spot-x', `${e.clientX - r.left}px`);
        e.currentTarget.style.setProperty('--spot-y', `${e.clientY - r.top}px`);
      }}
      className={`card spotlight group flex flex-col gap-5 overflow-hidden p-5 transition-colors duration-base hover:border-line-strong sm:p-6 ${className}`}
    >
      <div className="min-h-0 flex-1">{children}</div>
      <div>
        <h3 className="text-base font-semibold tracking-heading">{title}</h3>
        <p className="mt-1 text-sm leading-relaxed text-ink-300">{body}</p>
      </div>
    </article>
  );
}

function Features() {
  const t = useT();
  return (
    <section id="features" aria-labelledby="features-h" className="scroll-mt-20 px-5 py-24 sm:px-8 lg:py-32 2xl:px-16">
      <SectionHead eyebrow={t('Features')} id="features-h" title={t('Everything a session needs, in one room')} body={t('No juggling a call in one tab, a doc in another and a paste site in a third. The code, the call and the conversation stay together, and so does everything after.')} />
      <div className="mt-14 grid auto-rows-[minmax(220px,auto)] gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Tile className="md:col-span-2 lg:row-span-2" title={t('One editor, two cursors')} body={t('The editor from VS Code, synced live. See each other type, point at a line, run Python or JavaScript in the browser.')}>
          <EditorDemo />
        </Tile>
        <Tile title={t('Face to face')} body={t('A private video call beside the code, with screen share and voice-only for weak connections.')}>
          <CallDemo />
        </Tile>
        <Tile className="lg:row-span-2" title={t('Chat that knows code')} body={t('Send a snippet from the editor, share files, and keep the whole conversation with the session.')}>
          <ChatDemo />
        </Tile>
        <Tile title={t('Homework with real tests')} body={t('Set a problem with hidden tests. The student’s browser runs them; the server checks the answers.')}>
          <TestsDemo />
        </Tile>
        <Tile className="md:col-span-2" title={t('Every session, replayable')} body={t('Watch how the code changed, jump to bookmarks, then read the AI recap of what was covered and what to practise next.')}>
          <ReplayDemo />
        </Tile>
        <Tile title={t('Hints, not answers')} body={t('When the mentor allows it, the AI gives three levels of hint and never the finished code.')}>
          <HintDemo />
        </Tile>
        <Tile title={t('A shared whiteboard')} body={t('Sketch the array, the tree or the plan together, right over the code.')}>
          <BoardDemo />
        </Tile>
        <Tile className="md:col-span-2 lg:col-span-4" title={t('Practise when no mentor is free')} body={t('A mock interview with an AI interviewer: a fresh question, hints when you ask, and a score on the rubric mentors use. Or solve classic problems with tests, no AI needed.')}>
          <PracticeDemo />
        </Tile>
      </div>
    </section>
  );
}

function SectionHead({ eyebrow, id, title, body, side }: { eyebrow: string; id: string; title: string; body?: string; side?: boolean }) {
  return (
    <div data-reveal className={`mx-auto flex max-w-2xl flex-col items-center text-center ${side ? 'lg:mx-0 lg:items-start lg:text-left' : ''}`}>
      <p className="text-xs font-semibold uppercase tracking-[0.14em] text-accent">{eyebrow}</p>
      <h2 id={id} className="mt-3 text-3xl font-semibold tracking-display sm:text-[2.6rem] sm:leading-[1.1]">
        {title}
      </h2>
      {body && <p className="mt-4 text-[17px] leading-relaxed text-ink-300">{body}</p>}
    </div>
  );
}

function HowItWorks() {
  const t = useT();
  const steps = [
    { icon: CalendarPlus, title: t('Create a session'), body: t('Pick a time, a language and a template: DSA practice, code review, mock interview or debugging help.') },
    { icon: Link2, title: t('Share the link'), body: t('Your student opens it and waits in the lobby while their camera and microphone are checked. You let them in.') },
    { icon: Code2, title: t('Code together'), body: t('Write, run and talk it through. When you end, the replay, the recap and practice problems are ready.') },
  ];
  return (
    <section id="how" aria-labelledby="how-h" className="relative scroll-mt-20 border-y border-line bg-ink-900/30 py-24 lg:py-32">
      <div className="px-5 sm:px-8 2xl:px-16">
        <SectionHead eyebrow={t('How it works')} id="how-h" title={t('From link to live in under a minute')} />
        <div className="relative mt-16">
          <svg aria-hidden="true" className="absolute left-[16.6%] top-7 hidden h-4 w-[66.8%] overflow-visible md:block" viewBox="0 0 600 16" preserveAspectRatio="none" fill="none">
            <path d="M0 8 H600" stroke="rgb(var(--ink-700))" strokeWidth="2" strokeDasharray="4 6" vectorEffect="non-scaling-stroke" />
            <path data-draw d="M0 8 H600" stroke="url(#how-line)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
            <defs>
              <linearGradient id="how-line" x1="0" x2="600" y1="0" y2="0" gradientUnits="userSpaceOnUse">
                <stop stopColor="rgb(var(--mentor))" />
                <stop offset="1" stopColor="rgb(var(--student))" />
              </linearGradient>
            </defs>
          </svg>
          <ol className="grid gap-10 md:grid-cols-3 md:gap-8">
            {steps.map((s, i) => (
              <li key={s.title} data-reveal className="relative flex flex-col items-center text-center">
                <span className="relative grid size-14 place-items-center rounded-2xl border border-line-strong bg-ink-900 shadow-highlight">
                  <s.icon aria-hidden="true" className="size-6 text-accent" />
                  <span className="absolute -right-2 -top-2 grid size-6 place-items-center rounded-full bg-accent text-xs font-semibold text-ink-950">{i + 1}</span>
                </span>
                <h3 className="mt-5 text-lg font-semibold tracking-heading">{s.title}</h3>
                <p className="mt-2 max-w-xs text-[15px] leading-relaxed text-ink-300">{s.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}

// Until the numbers arrive (or if they never do) the strip shows facts about the product, in
// the same grid, so nothing moves when they swap.
function Numbers({ stats }: { stats: StatsPromise }) {
  return (
    <Suspense fallback={<NumbersGrid stats={null} />}>
      <NumbersFrom stats={stats} />
    </Suspense>
  );
}

function NumbersFrom({ stats }: { stats: StatsPromise }) {
  return <NumbersGrid stats={use(stats)} />;
}

function NumbersGrid({ stats }: { stats: LandingStats }) {
  const t = useT();
  const real = stats
    ? [
        { value: stats.sessionsHeld, label: t('sessions held') },
        { value: Math.round(stats.minutesTogether / 60), label: t('hours coding together') },
        { value: stats.homeworkChecked, label: t('homework hand-ins checked') },
        { value: stats.messages, label: t('chat messages sent') },
      ].filter((n) => n.value >= SHOW_FROM)
    : [];
  const facts = [
    { big: '0', label: t('things to install: the room opens in a browser tab') },
    { big: '2', label: t('languages that run in the browser, with tests and step-through') },
    { big: '20', label: t('files per session, with tabs and a file tree') },
    { big: 'हि / EN', label: t('the whole interface in Hindi or English') },
  ];
  return (
    <section aria-labelledby="numbers-h" className="px-5 py-24 sm:px-8 lg:py-28 2xl:px-16">
      <h2 id="numbers-h" className="sr-only">
        {real.length >= 2 ? t('CodeDuet in numbers') : t('CodeDuet at a glance')}
      </h2>
      <dl className="grid-fill gap-px overflow-hidden rounded-2xl border border-line bg-line [--col:15rem]">
        {real.length >= 2
          ? real.map((n) => (
              <div key={n.label} data-reveal className="flex flex-col gap-1 bg-ink-950 p-7">
                <dt className="order-2 text-sm text-ink-300">{n.label}</dt>
                <dd className="order-1 text-4xl font-semibold tracking-display text-ink-100">
                  <NumberTicker value={n.value} />
                </dd>
              </div>
            ))
          : facts.map((f) => (
              <div key={f.label} data-reveal className="flex flex-col gap-1 bg-ink-950 p-7">
                <dt className="order-2 text-sm leading-relaxed text-ink-300">{f.label}</dt>
                <dd className="order-1 text-4xl font-semibold tracking-display text-ink-100">{f.big}</dd>
              </div>
            ))}
      </dl>
      {real.length >= 2 && <p className="mt-3 text-center text-xs text-ink-500">{t('Live from the CodeDuet database, updated every few minutes.')}</p>}
    </section>
  );
}

function Faq() {
  const t = useT();
  const items = [
    [t('Do we need to install anything?'), t('No. The editor, the video call and running Python or JavaScript all happen in the browser. You can also add CodeDuet to your home screen like an app, for reminders.')],
    [t('Which languages can we run?'), t('Python and JavaScript, in the browser, with test cases, formatting, lint warnings as you type and a step-by-step view of how the code runs.')],
    [t('Can a student join without an account?'), t('When the site has guest joining switched on, a student can come in with just a name and save their account with an email later.')],
    [t('Who can get into a session?'), t('Only the people it was made for. The mentor lets each student in from the waiting room, and a session can also have a password.')],
    [t('What does the AI do?'), t('It is off for the student unless the mentor turns it on. It gives hints in three steps (never the finished code), explains a selection, estimates Big-O, and writes a recap and practice problems after the session.')],
    [t('Does it work in Hindi?'), t('Yes. The whole interface comes in Hindi and English, with dark, light and high-contrast themes.')],
  ];
  return (
    <section id="faq" aria-labelledby="faq-h" className="grid scroll-mt-20 gap-12 px-5 py-24 sm:px-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:py-28 2xl:px-16">
      <SectionHead eyebrow={t('FAQ')} id="faq-h" title={t('Questions, answered')} side />
      <div className="divide-y divide-line rounded-2xl border border-line bg-ink-900/40">
        {items.map(([q, a]) => (
          <details key={q} data-reveal className="group px-5 sm:px-6 [&_summary::-webkit-details-marker]:hidden">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-5 text-[15px] font-medium text-ink-100">
              {q}
              <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-ink-500 transition-transform duration-base group-open:rotate-180" />
            </summary>
            <p className="-mt-1 pb-5 text-[15px] leading-relaxed text-ink-300">{a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

function Cta() {
  const t = useT();
  return (
    <section aria-labelledby="cta-h" className="px-5 pb-24 sm:px-8 lg:pb-32 2xl:px-16">
      <div data-reveal className="border-beam relative overflow-hidden rounded-3xl border border-line-strong bg-ink-900 px-6 py-16 text-center sm:px-12 sm:py-20">
        <div aria-hidden="true" className="absolute inset-0 bg-[radial-gradient(50%_70%_at_50%_0%,rgb(var(--glow)/0.22),transparent_70%)]" />
        <div aria-hidden="true" className="dot-grid absolute inset-0 opacity-50" />
        <div className="relative flex flex-col items-center">
          <LogoMark size={44} />
          <h2 id="cta-h" className="mt-6 max-w-xl text-3xl font-semibold tracking-display sm:text-[2.6rem] sm:leading-[1.1]">
            {t('Your next session starts with a link')}
          </h2>
          <p className="mt-4 max-w-lg text-[17px] leading-relaxed text-ink-300">{t('Create a session, send the link, and start coding together in the time it takes to make tea.')}</p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Button asChild size="lg" className="shadow-glow-sm">
              <Link href="/signup">
                <Users aria-hidden="true" />
                {t('Create your account')}
              </Link>
            </Button>
            <Button asChild size="lg" variant="secondary">
              <Link href="/mentors">
                <MessageSquareText aria-hidden="true" />
                {t('Find a mentor')}
              </Link>
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}

function Footer() {
  const t = useT();
  const cols: [string, [string, string][]][] = [
    [t('Product'), [['#features', t('Features')], ['#how', t('How it works')], ['#faq', t('FAQ')]]],
    [t('Account'), [['/login', t('Log in')], ['/signup', t('Sign up')], ['/mentors', t('Find a mentor')]]],
    [t('CodeDuet'), [['/privacy', t('Privacy')], ['/terms', t('Terms')], ...(CONTACT_URL ? [[CONTACT_URL, t('Contact us')] as [string, string]] : []), ['/design-system', t('Design system')]]],
  ];
  return (
    <footer className="border-t border-line">
      <div className="grid gap-10 px-5 py-14 sm:px-8 2xl:px-16 md:grid-cols-[1.4fr_repeat(3,1fr)]">
        <div className="flex flex-col gap-4">
          <Wordmark />
          <p className="max-w-xs text-sm leading-relaxed text-ink-500">{t('Live 1-on-1 coding mentorship: one mentor, one student, one screen.')}</p>
          <ApiStatus />
        </div>
        {cols.map(([title, links]) => (
          <nav key={title} aria-label={title}>
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-ink-500">{title}</p>
            <ul className="mt-4 flex flex-col gap-2.5 text-sm touch:mt-2 touch:gap-0">
              {links.map(([href, label]) => (
                <li key={href}>
                  {!href.startsWith('/') ? (
                    <a href={href} className="text-ink-300 transition-colors duration-fast hover:text-ink-100 touch:inline-flex touch:min-h-11 touch:items-center">
                      {label}
                    </a>
                  ) : (
                    <Link href={href} className="text-ink-300 transition-colors duration-fast hover:text-ink-100 touch:inline-flex touch:min-h-11 touch:items-center">
                      {label}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="border-t border-line">
        <p className="px-5 py-6 text-xs 2xl:px-16 text-ink-500 sm:px-8">© 2026 CodeDuet</p>
      </div>
    </footer>
  );
}

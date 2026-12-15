'use client';

import { X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { Button } from './ui/Button';

// A short tour of the app shell (redesign, phase 2): four stops, each pointing at a real control
// marked with data-tour. It runs once, on the dashboard, after the welcome flow; it can be skipped
// at any point and taken again from ⌘K. Whether it is due is kept in this browser, per person.

const key = (userId: string) => `cd_tour:${userId}`;

export function startTourNextVisit(userId: string) {
  try {
    localStorage.setItem(key(userId), 'due');
  } catch {
    /* storage blocked: no tour, nothing else changes */
  }
}

/** Ask the shell to show the tour now (from ⌘K). */
export function takeTour() {
  window.dispatchEvent(new Event('cd:tour'));
}

// optional: shown only when its control is on screen (the practice card is for students, on the dashboard).
const STOPS: readonly { anchor: string; title: string; body: string; optional?: boolean }[] = [
  { anchor: 'nav', title: 'Everything in one place', body: 'Sessions, homework, practice, progress and your people are all in this menu.' },
  { anchor: 'search', title: 'Jump anywhere', body: 'Press Ctrl K (⌘K on a Mac) to open a page, or search what was said and written in your sessions.' },
  { anchor: 'practice', title: 'Practise any time', body: 'No mentor free? Practise an interview with the AI interviewer, or solve problems with tests.', optional: true },
  { anchor: 'notifications', title: 'Never miss a session', body: 'Booking requests, homework and reminders arrive here, and on your phone if you turn on push.' },
  { anchor: 'display', title: 'Make it yours', body: 'Switch between dark and light, raise the contrast, or read CodeDuet in Hindi.' },
];

// The visible element for a stop (the sidebar and the phone menu each carry one).
function findAnchor(name: string) {
  return [...document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`)].find((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });
}

type Rect = { top: number; left: number; width: number; height: number };

export function Tour({ userId, active }: { userId: string | null; active: boolean }) {
  const t = useT();
  const [step, setStep] = useState<number | null>(null);
  // The stops for this screen, settled when the tour opens.
  const [stops, setStops] = useState(STOPS);
  const begin = useCallback(() => {
    setStops(STOPS.filter((s) => !s.optional || findAnchor(s.anchor)));
    setStep(0);
  }, []);
  const [rect, setRect] = useState<Rect | null>(null);
  const [view, setView] = useState({ w: 1280, h: 800 });
  const cardRef = useRef<HTMLDivElement>(null);

  // Due after the welcome flow, and only on the page it was meant for.
  useEffect(() => {
    if (!userId || !active) return;
    try {
      if (localStorage.getItem(key(userId)) === 'due') {
        const id = window.setTimeout(begin, 600);
        return () => window.clearTimeout(id);
      }
    } catch {
      /* storage blocked */
    }
  }, [userId, active, begin]);

  useEffect(() => {
    const open = () => begin();
    window.addEventListener('cd:tour', open);
    return () => window.removeEventListener('cd:tour', open);
  }, []);

  const close = useCallback(() => {
    setStep(null);
    setRect(null);
    if (userId)
      try {
        localStorage.setItem(key(userId), 'done');
      } catch {
        /* storage blocked */
      }
  }, [userId]);

  // Measure the current stop's control, and again whenever the window moves under it.
  useLayoutEffect(() => {
    if (step === null) return;
    const measure = () => {
      setView({ w: window.innerWidth, h: window.innerHeight });
      const el = findAnchor(stops[step].anchor);
      if (!el) {
        setRect(null);
        return;
      }
      const r = el.getBoundingClientRect();
      setRect({ top: r.top, left: r.left, width: r.width, height: r.height });
    };
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [step]);

  useEffect(() => {
    if (step !== null) cardRef.current?.focus();
  }, [step]);

  if (step === null) return null;
  const stop = stops[step];
  const last = step === stops.length - 1;
  const pad = 6;
  const hole = rect && { top: rect.top - pad, left: rect.left - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 };

  // The card goes beside a control in the sidebar, under one in the top bar, and stays on screen.
  const { w: vw, h: vh } = view;
  const cardW = Math.min(340, vw - 24);
  let pos: React.CSSProperties = { left: (vw - cardW) / 2, top: vh / 3 };
  if (hole) {
    const beside = hole.left + hole.width + 16 + cardW <= vw && hole.height > 120;
    pos = beside
      ? { left: hole.left + hole.width + 16, top: Math.min(Math.max(12, hole.top + 24), vh - 260) }
      : { left: Math.min(Math.max(12, hole.left + hole.width - cardW), vw - cardW - 12), top: Math.min(hole.top + hole.height + 12, vh - 240) };
  }

  return (
    <div
      className="fixed inset-0 z-modal"
      onKeyDown={(e) => {
        if (e.key === 'Escape') close();
        // Tab stays inside the card while the tour is open.
        if (e.key === 'Tab' && cardRef.current) {
          const items = [...cardRef.current.querySelectorAll<HTMLElement>('button')];
          const first = items[0];
          const lastItem = items[items.length - 1];
          if (e.shiftKey && (document.activeElement === first || document.activeElement === cardRef.current)) {
            e.preventDefault();
            lastItem?.focus();
          } else if (!e.shiftKey && document.activeElement === lastItem) {
            e.preventDefault();
            first?.focus();
          }
        }
      }}
    >
      {/* The dimmed page with a lit hole around the control. Clicking outside ends the tour. */}
      <div aria-hidden="true" className="absolute inset-0" onClick={close} />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute rounded-xl border border-accent/70 shadow-[0_0_0_9999px_rgb(var(--ink-950)/0.72),0_0_0_4px_rgb(var(--mentor)/0.25)] transition-all duration-base ease-out motion-reduce:transition-none"
        style={hole ?? { top: vh / 2, left: vw / 2, width: 0, height: 0 }}
      />
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-body"
        tabIndex={-1}
        style={{ ...pos, width: cardW }}
        className="absolute flex flex-col gap-3 rounded-2xl border border-line-strong bg-overlay p-5 shadow-float outline-none animate-fade-up"
      >
        <div className="flex items-start justify-between gap-3">
          <p className="text-xs font-medium text-accent">{t('Step {0} of {1}', String(step + 1), String(stops.length))}</p>
          <button type="button" onClick={close} aria-label={t('Skip the tour')} className="-mr-2 -mt-2 grid size-8 place-items-center rounded-lg text-ink-500 transition-colors duration-fast hover:bg-ink-800 hover:text-ink-100">
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
        <h2 id="tour-title" className="text-base font-semibold tracking-heading text-ink-100">
          {t(stop.title)}
        </h2>
        <p id="tour-body" className="text-sm leading-relaxed text-ink-300">
          {t(stop.body)}
        </p>
        <div className="mt-1 flex items-center justify-between gap-2">
          <span aria-hidden="true" className="flex gap-1">
            {stops.map((s, i) => (
              <span key={s.anchor} className={`h-1.5 rounded-full transition-all duration-base ${i === step ? 'w-4 bg-accent' : 'w-1.5 bg-ink-700'}`} />
            ))}
          </span>
          <span className="flex gap-2">
            {step > 0 ? (
              <Button type="button" size="sm" variant="ghost" onClick={() => setStep(step - 1)}>
                {t('Back')}
              </Button>
            ) : (
              <Button type="button" size="sm" variant="ghost" onClick={close}>
                {t('Skip')}
              </Button>
            )}
            <Button type="button" size="sm" onClick={() => (last ? close() : setStep(step + 1))}>
              {last ? t('Done') : t('Next')}
            </Button>
          </span>
        </div>
      </div>
    </div>
  );
}

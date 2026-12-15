'use client';

import { Check, Lightbulb, Mic, MicOff, Play, Bookmark } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { AiOrb } from '../AiOrb';

// The landing page's bento tiles: each shows one thing CodeDuet does, as a small looping
// animation drawn from the real product (the same names, colours and wording as the room).
// All decorative (aria-hidden); the tile's heading and sentence carry the meaning. A loop only
// runs while its tile is on screen, and with reduced motion it shows its finished state.

function useLoop<T extends HTMLElement>(steps: number, ms: number) {
  const ref = useRef<T>(null);
  const [step, setStep] = useState(steps - 1);
  useEffect(() => {
    const el = ref.current;
    if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const io = new IntersectionObserver(([e]) => {
      clearInterval(timer);
      if (!e.isIntersecting) return;
      setStep(0);
      timer = setInterval(() => setStep((s) => (s + 1) % steps), ms);
    });
    io.observe(el);
    return () => {
      io.disconnect();
      clearInterval(timer);
    };
  }, [steps, ms]);
  return [ref, step] as const;
}

function Caret({ name, tone }: { name: string; tone: 'mentor' | 'student' }) {
  const bg = tone === 'mentor' ? 'bg-mentor' : 'bg-student';
  return (
    <span className="relative inline-block h-[1.15em] w-0 align-text-bottom">
      <span className={`absolute inset-y-0 left-0 w-[2px] ${bg}`} />
      <span className={`absolute -top-4 left-0 whitespace-nowrap rounded-sm px-1 font-sans text-[9px] font-semibold leading-[14px] text-ink-950 ${bg}`}>{name}</span>
    </span>
  );
}

const CODE = ['def two_sum(nums, target):', '    seen = {}', '    for i, x in enumerate(nums):', '        if target - x in seen:', '            return [seen[target - x], i]', '        seen[x] = i'];
const TOTAL = CODE.reduce((n, l) => n + l.length, 0);

// The student types; the mentor's cursor waits on the line she is pointing at.
export function EditorDemo() {
  const t = useT();
  const [ref, step] = useLoop<HTMLDivElement>(TOTAL / 3 + 18, 70);
  let left = Math.min(TOTAL, step * 3);
  const done = step * 3 >= TOTAL + 9;
  return (
    <div ref={ref} aria-hidden="true" className="flex h-full flex-col overflow-hidden rounded-xl border border-line bg-ink-950/80 font-mono text-[12.5px] leading-6 shadow-highlight">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2 font-sans text-[11px] text-ink-500">
        <span className="flex gap-1.5">
          <span className="size-2.5 rounded-full bg-ink-700" />
          <span className="size-2.5 rounded-full bg-ink-700" />
          <span className="size-2.5 rounded-full bg-ink-700" />
        </span>
        <span className="text-ink-300">main.py</span>
        <span className="ml-auto rounded-full bg-success/15 px-2 py-0.5 text-success">Live · synced</span>
      </div>
      <div className="flex-1 px-1 py-3">
        {CODE.map((line, i) => {
          const shown = line.slice(0, Math.max(0, left));
          const typing = left > 0 && left <= line.length;
          left -= line.length;
          return (
            <div key={i} className={`flex whitespace-pre ${i === 3 ? 'bg-mentor/[0.07]' : ''}`}>
              <span className="w-8 shrink-0 select-none pr-3 text-right text-ink-500/70">{i + 1}</span>
              <span className="text-ink-100">
                {highlight(shown)}
                {typing && <Caret name="Aarav" tone="student" />}
                {i === 3 && !typing && <span className="ml-3"><Caret name="Meera" tone="mentor" /></span>}
              </span>
            </div>
          );
        })}
      </div>
      <div className="border-t border-line px-3 py-2.5">
        <div className="flex items-center gap-2 font-sans text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-500">
          {t('Output')}
          <span className={`ml-auto flex items-center gap-1 rounded-md px-1.5 py-0.5 normal-case tracking-normal transition-colors duration-base ${done ? 'bg-student/15 text-student' : 'bg-ink-800 text-ink-500'}`}>
            <Play className="size-2.5 fill-current" /> {t('Run')}
          </span>
        </div>
        <div className="mt-1.5 min-h-[3rem] text-[12px] leading-6">
          {done ? (
            <div className="animate-fade-up">
              <div className="text-ink-500">&gt;&gt;&gt; two_sum([2, 7, 11, 15], 9)</div>
              <div className="text-success">[0, 1]</div>
            </div>
          ) : (
            <div className="font-sans text-ink-500">Ctrl+Enter</div>
          )}
        </div>
      </div>
    </div>
  );
}

const KEYWORDS = /\b(def|for|in|if|return)\b/g;
function highlight(text: string) {
  const parts = text.split(KEYWORDS);
  return parts.map((p, i) => (i % 2 ? <span key={i} className="text-mentor">{p}</span> : <span key={i}>{p}</span>));
}

export function CallDemo() {
  const t = useT();
  const [ref, step] = useLoop<HTMLDivElement>(4, 1400);
  const speaking = step % 2 === 0 ? 'mentor' : 'student';
  const tile = (who: 'mentor' | 'student', name: string, initials: string) => (
    <div className={`relative grid aspect-[4/3] place-items-center rounded-xl border bg-gradient-to-br transition-colors duration-slow ${who === 'mentor' ? 'from-mentor/25 to-ink-900' : 'from-student/20 to-ink-900'} ${speaking === who ? 'border-success/70 shadow-[0_0_0_3px_rgb(var(--success)/0.15)]' : 'border-line'}`}>
      <span className={`grid size-11 place-items-center rounded-full text-sm font-semibold text-ink-950 ${who === 'mentor' ? 'bg-mentor' : 'bg-student'}`}>{initials}</span>
      <span className="absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded-md bg-ink-950/70 px-1.5 py-0.5 text-[10px] text-ink-100">
        {speaking === who ? <Mic className="size-3 text-success" /> : <MicOff className="size-3 text-ink-500" />}
        {name}
      </span>
    </div>
  );
  return (
    <div ref={ref} aria-hidden="true" className="flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-2">
        {tile('mentor', 'Meera', 'MI')}
        {tile('student', 'Aarav', 'AS')}
      </div>
      <span className="self-start rounded-full border border-success/30 bg-success/10 px-2 py-0.5 text-[10px] text-success">{t('Good connection')}</span>
    </div>
  );
}

export function ChatDemo() {
  const t = useT();
  const [ref, step] = useLoop<HTMLDivElement>(5, 1400);
  const messages = [
    { who: 'student', text: t('Why does mine time out on big inputs?') },
    { who: 'mentor', text: t('Two loops is O(n²). What could remember what you’ve seen?') },
    { who: 'student', code: 'seen = {}' },
    { who: 'mentor', text: t('Exactly. Try it.') },
  ] as const;
  const shown = Math.min(messages.length, step + 2);
  return (
    <div ref={ref} aria-hidden="true" className="flex h-full min-h-[300px] flex-col overflow-hidden rounded-xl border border-line bg-ink-950/80 text-[12px]">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2 text-[11px]">
        <span className="font-medium text-ink-300">{t('Chat')}</span>
        <span className="ml-auto flex -space-x-1">
          <span className="grid size-6 place-items-center rounded-full bg-mentor text-[8px] font-semibold text-ink-950 ring-2 ring-ink-950">MI</span>
          <span className="grid size-6 place-items-center rounded-full bg-student text-[8px] font-semibold text-ink-950 ring-2 ring-ink-950">AS</span>
        </span>
      </div>
      <div className="flex flex-1 flex-col justify-end gap-2 p-3">
      <span className="self-center rounded-full bg-ink-800/70 px-2 py-0.5 text-[10px] text-ink-500">{t('{0} joined the session', 'Aarav Sharma')}</span>
      {messages.slice(0, shown).map((m, i) => (
        <div key={i} className={`flex max-w-[88%] animate-fade-up flex-col gap-0.5 ${m.who === 'mentor' ? 'self-end items-end' : 'self-start'}`}>
          <span className={`text-[10px] font-medium ${m.who === 'mentor' ? 'text-mentor' : 'text-student'}`}>{m.who === 'mentor' ? 'Meera' : 'Aarav'}</span>
          {'code' in m ? (
            <code className="rounded-lg border border-line bg-ink-950 px-2.5 py-1.5 font-mono text-[11.5px] text-ink-100">{m.code}</code>
          ) : (
            <span className={`rounded-2xl px-3 py-1.5 leading-snug ${m.who === 'mentor' ? 'rounded-br-md bg-mentor/20 text-ink-100' : 'rounded-bl-md bg-ink-800 text-ink-100'}`}>{m.text}</span>
          )}
        </div>
      ))}
      </div>
      <div className="flex items-center gap-2 border-t border-line p-2">
        <span className="flex-1 truncate rounded-lg border border-line bg-ink-900 px-2.5 py-1.5 text-ink-500">{t('Message…')}</span>
        <span className="rounded-lg bg-mentor/20 px-2 py-1.5 font-mono text-[10px] text-mentor">&lt;/&gt;</span>
      </div>
    </div>
  );
}

export function TestsDemo() {
  const t = useT();
  const [ref, step] = useLoop<HTMLDivElement>(6, 700);
  const tests = ['[2,7,11,15], 9 → [0,1]', '[3,2,4], 6 → [1,2]', '[3,3], 6 → [0,1]'];
  const done = Math.min(tests.length, step);
  return (
    <div ref={ref} aria-hidden="true" className="flex flex-col gap-1.5 font-mono text-[11.5px]">
      {tests.map((x, i) => (
        <div key={x} className="flex items-center gap-2 rounded-lg border border-line bg-ink-950/70 px-2.5 py-1.5">
          <span className={`grid size-4 place-items-center rounded-full transition-colors duration-base ${i < done ? 'bg-success text-ink-950' : 'border border-ink-700'}`}>{i < done && <Check className="size-3" strokeWidth={3} />}</span>
          <span className="truncate text-ink-300">{x}</span>
        </div>
      ))}
      <span className={`mt-1 font-sans text-xs font-medium transition-colors duration-base ${done === tests.length ? 'text-success' : 'text-ink-500'}`}>{t('{0} of {1} tests passed', done, tests.length)}</span>
    </div>
  );
}

export function ReplayDemo() {
  const [ref, step] = useLoop<HTMLDivElement>(60, 90);
  const at = step / 59;
  const marks = [0.18, 0.47, 0.8];
  const minutes = Math.round(at * 42);
  return (
    <div ref={ref} aria-hidden="true" className="flex flex-col gap-3">
      <div className="flex items-end gap-[3px]" style={{ height: 44 }}>
        {Array.from({ length: 56 }, (_, i) => {
          // Whole numbers: the server and the browser must write the same style text.
          const h = Math.round(18 + Math.abs(Math.sin(i * 1.7) * 18 + Math.cos(i * 0.6) * 10));
          return <span key={i} className={`flex-1 rounded-sm transition-colors duration-fast ${i / 55 <= at ? 'bg-mentor/70' : 'bg-ink-700/70'}`} style={{ height: `${Math.min(100, h * 2)}%` }} />;
        })}
      </div>
      <div className="relative h-1.5 rounded-full bg-ink-800">
        <span className="absolute inset-y-0 left-0 rounded-full bg-mentor" style={{ width: `${at * 100}%` }} />
        {marks.map((m) => (
          <Bookmark key={m} className="absolute -top-4 size-3 -translate-x-1/2 fill-amber-300 text-amber-300" style={{ left: `${m * 100}%` }} />
        ))}
        <span className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-ink-950 bg-ink-100" style={{ left: `${at * 100}%` }} />
      </div>
      <div className="flex items-center justify-between font-mono text-[11px] text-ink-500">
        <span className="flex items-center gap-1.5 text-ink-300">
          <Play className="size-3 fill-current" /> {String(minutes).padStart(2, '0')}:{String((step * 7) % 60).padStart(2, '0')}
        </span>
        <span>42:00 · 2×</span>
      </div>
    </div>
  );
}

export function HintDemo() {
  const t = useT();
  const [ref, step] = useLoop<HTMLDivElement>(3, 2200);
  const levels = [
    { name: t('Nudge'), text: t('What have you already seen by the time you reach x?') },
    { name: t('Idea'), text: t('Keep each number’s index in a dictionary as you go.') },
    { name: t('Outline'), text: t('For each x: if target − x is stored, return both indexes; else store x.') },
  ];
  return (
    <div ref={ref} aria-hidden="true" className="flex flex-col gap-2.5">
      <div className="flex gap-1.5">
        {levels.map((l, i) => (
          <span key={l.name} className={`rounded-full border px-2 py-0.5 text-[10.5px] transition-colors duration-base ${i === step ? 'border-amber-300/50 bg-amber-300/10 text-amber-300' : 'border-line text-ink-500'}`}>
            {i + 1}. {l.name}
          </span>
        ))}
      </div>
      <p key={step} className="flex animate-fade-up gap-2 rounded-xl border border-line bg-ink-950/70 p-2.5 text-[12px] leading-snug text-ink-100">
        <Lightbulb className="mt-0.5 size-3.5 shrink-0 text-amber-300" />
        {levels[step].text}
      </p>
    </div>
  );
}

export function BoardDemo() {
  const [ref, step] = useLoop<HTMLDivElement>(2, 3600);
  return (
    <div ref={ref} aria-hidden="true" className="relative">
      <svg key={step} viewBox="0 0 220 96" className="w-full" fill="none" strokeLinecap="round" strokeLinejoin="round">
        {[0, 1, 2, 3].map((i) => (
          <rect key={i} x={14 + i * 40} y={38} width={34} height={28} rx={5} pathLength={1} className="board-draw stroke-ink-300" strokeWidth={1.6} style={{ animationDelay: `${i * 0.18}s` }} />
        ))}
        {['2', '7', '11', '15'].map((n, i) => (
          <text key={n} x={31 + i * 40} y={57} textAnchor="middle" className="fill-ink-100 font-mono text-[11px]">
            {n}
          </text>
        ))}
        <path d="M31 30 C 40 8, 62 8, 71 30" pathLength={1} className="board-draw stroke-mentor" strokeWidth={2} style={{ animationDelay: '0.9s' }} />
        <path d="M66 25 l5 5 l3 -7" pathLength={1} className="board-draw stroke-mentor" strokeWidth={2} style={{ animationDelay: '1.3s' }} />
        <text x={51} y={12} textAnchor="middle" className="board-fade fill-mentor font-sans text-[10px] font-semibold" style={{ animationDelay: '1.4s' }}>
          9
        </text>
        <path d="M150 80 q 20 12 50 0" pathLength={1} className="board-draw stroke-student" strokeWidth={2} style={{ animationDelay: '1.7s' }} />
      </svg>
    </div>
  );
}

// Practice with the AI interviewer: it writes a question, then scores the answer on the rubric.
export function PracticeDemo() {
  const t = useT();
  const [ref, step] = useLoop<HTMLDivElement>(3, 2400);
  const scores = [
    [t('Problem solving'), 4],
    [t('Communication'), 3],
    [t('Code quality'), 4],
    [t('Edge cases'), 2],
  ] as const;
  return (
    <div ref={ref} aria-hidden="true" className="flex h-full items-center gap-5">
      <AiOrb thinking={step === 0} size={56} />
      <div key={step} className="flex min-w-0 flex-1 animate-fade-up flex-col gap-2 text-[12px]">
        {step === 0 && <p className="text-ink-300">{t('Writing your question…')}</p>}
        {step === 1 && (
          <>
            <p className="text-sm font-semibold text-ink-100">{t('Two numbers that add up')}</p>
            <p className="text-ink-500">{t('Easy')} · {t('Hash maps')} · 20 min · {t('{0} hints left', 3)}</p>
          </>
        )}
        {step === 2 && (
          <div className="grid gap-1.5">
            {scores.map(([name, n]) => (
              <div key={name} className="grid grid-cols-[7.5rem_1fr_auto] items-center gap-2">
                <span className="truncate text-ink-300">{name}</span>
                <span className="h-1.5 overflow-hidden rounded-full bg-ink-800">
                  <span className="block h-full rounded-full bg-accent" style={{ width: `${n * 20}%` }} />
                </span>
                <span className="tabular-nums text-ink-100">{n} / 5</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

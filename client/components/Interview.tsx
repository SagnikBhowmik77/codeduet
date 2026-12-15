'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CRITERIA,
  interviewApi,
  questionsApi,
  RECOMMENDATIONS,
  type ApiError,
  type Criterion,
  type Difficulty,
  type Interview,
  type InterviewState,
  type Question,
  type Recommendation,
  type Scores,
  type Session,
} from '@/lib/api';
import { getSocket, useSocketEvent } from '@/lib/socket';
import { useT } from '@/lib/i18n';

// Mock interview mode (step 9G; see server/src/interviews.ts). The mentor picks a problem, which
// stays hidden from the student until it is revealed; revealing starts the clock. Afterwards the
// mentor scores four things from 1 to 5, and the student sees the report once the session is over.

const ERRORS: Record<string, string> = {
  mentor_only: 'Only the mentor can do this.',
  not_live: 'Reveal the problem once the session is live.',
  already_revealed: 'The problem has been revealed, so it can no longer be changed.',
  no_problem: 'Pick a problem first.',
  not_revealed: 'The interview has not started yet.',
  session_over: 'This session is over.',
  question_not_found: 'That question is no longer in your bank.',
  bank_full: 'Your question bank is full.',
  interviews_not_configured: 'Interview mode is not set up on this server yet.',
  invalid: 'Some fields are not valid.',
};
export const interviewErrorText = (e: unknown) => {
  const err = e as ApiError;
  return ERRORS[err?.code] ?? err?.message ?? 'Something went wrong.';
};

export const DIFFICULTY_LABEL: Record<Difficulty, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };
const DIFFICULTY_STYLE: Record<Difficulty, string> = {
  easy: 'border-student/50 text-student',
  medium: 'border-amber-400/50 text-amber-300',
  hard: 'border-red-400/50 text-red-300',
};
export function DifficultyTag({ difficulty }: { difficulty: Difficulty }) {
  const tr = useT();
  return <span className={`rounded-full border px-2 py-0.5 text-[11px] ${DIFFICULTY_STYLE[difficulty]}`}>{tr(DIFFICULTY_LABEL[difficulty])}</span>;
}
export function TopicTags({ topics }: { topics: string[] }) {
  return (
    <>
      {topics.map((t) => (
        <span key={t} className="rounded-full bg-ink-800 px-2 py-0.5 text-[11px] text-ink-300">
          {t}
        </span>
      ))}
    </>
  );
}

// ── The interview of one session, kept current ──
export function useInterview(sessionId: string) {
  const [state, setState] = useState<InterviewState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const refresh = useCallback(
    () =>
      interviewApi
        .get(sessionId)
        .then((s) => alive.current && setState(s))
        .catch((e) => alive.current && setError(interviewErrorText(e))),
    [sessionId],
  );
  useEffect(() => {
    void refresh();
    // After a reconnect, something may have changed while we were away.
    const socket = getSocket();
    const again = () => void refresh();
    socket.on('connect', again);
    return () => {
      socket.off('connect', again);
    };
  }, [refresh]);
  // Each person sees a different part of it, so the news carries no data: ask again.
  useSocketEvent<{ sessionId: string }>('interview:changed', (m) => {
    if (m.sessionId === sessionId) void refresh();
  });
  const run = useCallback(async (fn: () => Promise<InterviewState>) => {
    setBusy(true);
    setError(null);
    try {
      const next = await fn();
      if (alive.current) setState(next);
      return true;
    } catch (e) {
      if (alive.current) setError(interviewErrorText(e));
      return false;
    } finally {
      if (alive.current) setBusy(false);
    }
  }, []);
  return { state, error, busy, run, clearError: () => setError(null) };
}
type InterviewHook = ReturnType<typeof useInterview>;

const mmss = (ms: number) => {
  const s = Math.floor(Math.abs(ms) / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

// The interview clock: time left, then time over (in red), or how long it took once finished.
function Clock({ interview: i }: { interview: Interview }) {
  const tr = useT();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (i.finishedAt) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [i.finishedAt]);
  if (!i.revealedAt) return null;
  return <InterviewClock start={i.revealedAt} minutes={i.minutes} end={i.finishedAt} now={now} tr={tr} />;
}

// The same clock for the AI interview (redesign phase 5): it ticks by itself unless given `now`.
export function InterviewClock({ start: startedAt, minutes, end, now: given, tr: givenTr }: { start: string; minutes: number; end?: string | null; now?: number; tr?: ReturnType<typeof useT> }) {
  const ownTr = useT();
  const tr = givenTr ?? ownTr;
  const [ticking, setTicking] = useState(() => Date.now());
  useEffect(() => {
    if (end || given !== undefined) return;
    const t = setInterval(() => setTicking(Date.now()), 1000);
    return () => clearInterval(t);
  }, [end, given]);
  const now = given ?? ticking;
  const start = new Date(startedAt).getTime();
  if (end) {
    return <span className="font-mono text-xs text-ink-300" title={tr("How long the interview took")}>{tr("Took")}{' '}{mmss(new Date(end).getTime() - start)}</span>;
  }
  const left = start + minutes * 60_000 - now;
  return (
    <span
      role="timer"
      aria-label={left >= 0 ? tr("{0} left", mmss(left)) : tr("{0} over time", mmss(left))}
      className={`rounded-md px-2 py-0.5 font-mono text-sm tabular-nums ${left >= 0 ? (left < 5 * 60_000 ? 'bg-amber-400/10 text-amber-300' : 'bg-ink-950 text-ink-100') : 'bg-red-500/10 text-red-300'}`}
    >
      {left >= 0 ? tr("{0} left", mmss(left)) : tr("+{0} over", mmss(left))}
    </span>
  );
}

function Prompt({ text }: { text: string }) {
  return <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink-100">{text}</p>;
}

// ── In the live room ──
export function InterviewBar({ session: s }: { session: Session }) {
  const tr = useT();
  const hook = useInterview(s.id);
  const { state, error, busy, run } = hook;
  const isMentor = s.myRole === 'mentor';
  const live = s.status === 'live';
  const [open, setOpen] = useState(s.template === 'mock_interview');
  const [changing, setChanging] = useState(false);
  const [scoring, setScoring] = useState(false);
  // Open the bar when the problem is revealed, so the student sees it without looking for it.
  const revealedAt = state?.interview?.revealedAt ?? null;
  useEffect(() => {
    if (revealedAt) setOpen(true);
  }, [revealedAt]);
  if (!state) return null;
  const i = state.interview;
  if (!i && !isMentor) return null;

  const btn = 'rounded-lg border border-ink-700 px-2.5 py-1 text-xs transition hover:border-ink-500 disabled:opacity-50';
  const header = (
    <div className="flex flex-wrap items-center gap-2">
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="text-xs font-medium uppercase tracking-wider text-ink-500 hover:text-ink-300">
        {open ? '▾' : '▸'}{' '}{tr("Mock interview")}</button>
      {i?.revealedAt ? (
        <>
          <span className="text-sm font-medium">{i.title}</span>
          {i.difficulty && <DifficultyTag difficulty={i.difficulty} />}
          <Clock interview={i} />
        </>
      ) : i ? (
        <span className="text-xs text-ink-300">{isMentor ? tr("Ready: {0} · not revealed yet", i.title) : tr("Your interviewer has a problem ready ({0} min)", i.minutes)}</span>
      ) : (
        <span className="text-xs text-ink-500">{tr("Pick a hidden problem, reveal it to start the clock, then score the interview.")}</span>
      )}
      {isMentor && i?.revealedAt && (
        <span className="ml-auto flex gap-1.5">
          {!i.finishedAt && (
            <button className={btn} disabled={busy} onClick={() => void run(() => interviewApi.finish(s.id))} title={tr("Stop the clock")}>{tr("■ Finish")}</button>
          )}
          <button
            className={`${btn} ${scoring ? 'border-mentor text-mentor' : ''}`}
            onClick={() => {
              setScoring((v) => !v);
              setOpen(true);
            }}
            aria-pressed={scoring}
          >{tr("★ Score")}{i.scoredAt ? 'd' : ''}
          </button>
        </span>
      )}
    </div>
  );

  return (
    <section className="flex max-h-[45vh] flex-col gap-2 overflow-y-auto rounded-xl border border-ink-800 bg-ink-900 px-3 py-2" aria-label={tr("Mock interview")}>
      {header}
      {error && (
        <p role="alert" className="text-xs text-red-300">
          {tr(error)}
        </p>
      )}
      {open && (
        <>
          {isMentor && state.canEdit && (!i || changing) && (
            <Picker
              session={s}
              busy={busy}
              current={i}
              onCancel={i ? () => setChanging(false) : undefined}
              onChoose={async (input) => {
                if (await run(() => interviewApi.choose(s.id, input))) setChanging(false);
              }}
            />
          )}
          {isMentor && i && !i.revealedAt && !changing && (
            <div className="flex flex-col gap-2">
              <QuestionPreview interview={i} />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  disabled={busy || !live}
                  onClick={() => void run(() => interviewApi.reveal(s.id))}
                  className="rounded-lg bg-mentor px-3 py-1.5 text-xs font-medium text-ink-950 transition hover:brightness-110 disabled:opacity-50"
                  title={live ? tr("Show the problem to the student and start the clock") : tr("Start the session first")}
                >{tr("Reveal and start the clock (")}{i.minutes}{' '}{tr("min)")}</button>
                <button className={btn} disabled={busy} onClick={() => setChanging(true)}>{tr("Change")}</button>
                <button className={btn} disabled={busy} onClick={() => void run(() => interviewApi.clear(s.id))}>{tr("Remove")}</button>
                {!live && <span className="text-[11px] text-ink-500">{tr("You can reveal it once the session has started.")}</span>}
              </div>
            </div>
          )}
          {!isMentor && i && !i.revealedAt && <p className="text-sm text-ink-300">{tr("The problem appears here, and in the editor, when your interviewer starts the interview. Think aloud as you work.")}</p>}
          {i?.revealedAt && (
            <div className="flex flex-col gap-2">
              {i.topics.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  <TopicTags topics={i.topics} />
                </div>
              )}
              <Prompt text={i.prompt} />
              {isMentor && i.interviewerNotes && <Notes text={i.interviewerNotes} />}
            </div>
          )}
          {isMentor && scoring && i?.revealedAt && <Rubric sessionId={s.id} interview={i} hook={hook} onSaved={() => setScoring(false)} />}
        </>
      )}
    </section>
  );
}

function Notes({ text }: { text: string }) {
  const tr = useT();
  return (
    <details className="rounded-lg border border-ink-800 bg-ink-950 px-2 py-1 text-xs">
      <summary className="cursor-pointer text-ink-300">{tr("Your notes (only you see these)")}</summary>
      <p className="mt-1 whitespace-pre-wrap text-ink-100">{text}</p>
    </details>
  );
}

function QuestionPreview({ interview: i }: { interview: Interview }) {
  const tr = useT();
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-dashed border-ink-700 p-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-sm font-medium">{i.title}</span>
        {i.difficulty && <DifficultyTag difficulty={i.difficulty} />}
        <TopicTags topics={i.topics} />
        <span className="ml-auto text-[11px] text-ink-500">{tr("Hidden from the student")}</span>
      </div>
      <p className="line-clamp-3 whitespace-pre-wrap text-xs text-ink-300">{i.prompt}</p>
      {i.interviewerNotes && <Notes text={i.interviewerNotes} />}
    </div>
  );
}

type ChooseInput = Parameters<typeof interviewApi.choose>[1];

// Pick a question from the bank (search, difficulty, topic), or write one just for this session.
function Picker({ session: s, busy, current, onChoose, onCancel }: { session: Session; busy: boolean; current: Interview | null; onChoose: (input: ChooseInput) => void; onCancel?: () => void }) {
  const tr = useT();
  const [bank, setBank] = useState<Question[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mode, setMode] = useState<'bank' | 'write'>('bank');
  const [search, setSearch] = useState('');
  const [difficulty, setDifficulty] = useState<Difficulty | ''>('');
  const [topic, setTopic] = useState('');
  const [picked, setPicked] = useState<string | null>(current?.questionId ?? null);
  const [minutes, setMinutes] = useState(current?.minutes ?? 45);
  const [draft, setDraft] = useState({ title: '', prompt: '', difficulty: 'medium' as Difficulty, topics: '', interviewerNotes: '' });

  useEffect(() => {
    questionsApi
      .list()
      .then((list) => {
        setBank(list);
        if (!list.length) setMode('write');
      })
      .catch((e) => setLoadError(interviewErrorText(e)));
  }, []);
  const topics = useMemo(() => [...new Set((bank ?? []).flatMap((q) => q.topics))].sort(), [bank]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (bank ?? []).filter(
      (x) => (!difficulty || x.difficulty === difficulty) && (!topic || x.topics.includes(topic)) && (!q || x.title.toLowerCase().includes(q) || x.prompt.toLowerCase().includes(q)),
    );
  }, [bank, search, difficulty, topic]);
  const field = 'rounded-lg border border-ink-700 bg-ink-950 px-2 py-1 text-xs';
  const canSet = mode === 'bank' ? Boolean(picked) : Boolean(draft.title.trim() && draft.prompt.trim());

  function submit() {
    if (mode === 'bank' && picked) onChoose({ questionId: picked, minutes });
    else if (mode === 'write')
      onChoose({
        title: draft.title.trim(),
        prompt: draft.prompt.trim(),
        difficulty: draft.difficulty,
        topics: draft.topics.split(',').map((t) => t.trim()).filter(Boolean).slice(0, 8),
        interviewerNotes: draft.interviewerNotes.trim(),
        minutes,
      });
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border border-ink-800 bg-ink-950 p-0.5 text-xs" role="tablist" aria-label={tr("Where the problem comes from")}>
          {(['bank', 'write'] as const).map((m) => (
            <button key={m} role="tab" aria-selected={mode === m} onClick={() => setMode(m)} className={`rounded-md px-2.5 py-1 ${mode === m ? 'bg-ink-800 text-ink-100' : 'text-ink-500 hover:text-ink-100'}`}>
              {m === 'bank' ? tr("From your question bank") : tr("Write one here")}
            </button>
          ))}
        </div>
        <Link href="/questions" target="_blank" className="text-xs text-mentor hover:underline">{tr("Manage question bank ↗")}</Link>
      </div>

      {mode === 'bank' && (
        <>
          {loadError && <p role="alert" className="text-xs text-red-300">{tr(loadError)}</p>}
          {bank === null && !loadError && <p className="text-xs text-ink-500">{tr("Loading your questions…")}</p>}
          {bank && bank.length === 0 && <p className="text-xs text-ink-500">{tr("Your question bank is empty. Write a problem here, or add questions to the bank.")}</p>}
          {bank && bank.length > 0 && (
            <>
              <div className="flex flex-wrap gap-2">
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("Search questions")} aria-label={tr("Search questions")} className={`${field} min-w-40 flex-1`} />
                <select value={difficulty} onChange={(e) => setDifficulty(e.target.value as Difficulty | '')} aria-label={tr("Difficulty")} className={field}>
                  <option value="">{tr("Any difficulty")}</option>
                  <option value="easy">{tr("Easy")}</option>
                  <option value="medium">{tr("Medium")}</option>
                  <option value="hard">{tr("Hard")}</option>
                </select>
                <select value={topic} onChange={(e) => setTopic(e.target.value)} aria-label={tr("Topic")} className={field}>
                  <option value="">{tr("Any topic")}</option>
                  {topics.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto" role="listbox" aria-label={tr("Questions")}>
                {shown.length === 0 && <li className="text-xs text-ink-500">{tr("No question matches.")}</li>}
                {shown.map((q) => (
                  <li key={q.id}>
                    <button
                      role="option"
                      aria-selected={picked === q.id}
                      onClick={() => setPicked(q.id)}
                      className={`flex w-full flex-wrap items-center gap-1.5 rounded-lg border px-2 py-1.5 text-left transition ${picked === q.id ? 'border-mentor bg-mentor-soft' : 'border-ink-800 hover:border-ink-500'}`}
                    >
                      <span className="text-sm">{q.title}</span>
                      <DifficultyTag difficulty={q.difficulty} />
                      <TopicTags topics={q.topics} />
                      {(s.language === 'python' ? q.starterPython : q.starterJavascript).trim() && <span className="text-[10px] text-ink-500">{tr("has starter code")}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}

      {mode === 'write' && (
        <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
          <input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} maxLength={120} placeholder={tr("Title, e.g. Two Sum")} aria-label={tr("Title")} className={field} />
          <select value={draft.difficulty} onChange={(e) => setDraft({ ...draft, difficulty: e.target.value as Difficulty })} aria-label={tr("Difficulty")} className={field}>
            <option value="easy">{tr("Easy")}</option>
            <option value="medium">{tr("Medium")}</option>
            <option value="hard">{tr("Hard")}</option>
          </select>
          <textarea value={draft.prompt} onChange={(e) => setDraft({ ...draft, prompt: e.target.value })} maxLength={8000} rows={4} placeholder={tr("The problem, as the student will see it")} aria-label={tr("Problem")} className={`${field} sm:col-span-2`} />
          <input value={draft.topics} onChange={(e) => setDraft({ ...draft, topics: e.target.value })} placeholder={tr("Topics, comma separated (arrays, hashing)")} aria-label={tr("Topics")} className={`${field} sm:col-span-2`} />
          <textarea value={draft.interviewerNotes} onChange={(e) => setDraft({ ...draft, interviewerNotes: e.target.value })} maxLength={4000} rows={2} placeholder={tr("Your notes: a good answer, follow-up questions (only you see these)")} aria-label={tr("Interviewer notes")} className={`${field} sm:col-span-2`} />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1 text-xs text-ink-300">{tr("Time")}<input type="number" min={5} max={180} value={minutes} onChange={(e) => setMinutes(Math.min(180, Math.max(5, Number(e.target.value) || 45)))} className={`${field} w-16`} aria-label={tr("Minutes")} />{tr("min")}</label>
        <button onClick={submit} disabled={busy || !canSet} className="rounded-lg bg-mentor px-3 py-1.5 text-xs font-medium text-ink-950 transition hover:brightness-110 disabled:opacity-50">
          {current ? tr("Use this problem") : tr("Set the problem (hidden)")}
        </button>
        {onCancel && (
          <button onClick={onCancel} className="text-xs text-ink-500 hover:text-ink-300">{tr("Cancel")}</button>
        )}
      </div>
    </div>
  );
}

// ── Scoring ──
function Rubric({ sessionId, interview: i, hook, onSaved }: { sessionId: string; interview: Interview; hook: InterviewHook; onSaved?: () => void }) {
  const tr = useT();
  const [scores, setScores] = useState<Scores>(() => structuredClone(i.scores ?? {}));
  const [recommendation, setRecommendation] = useState<Recommendation | null>(i.recommendation);
  const [feedback, setFeedback] = useState(i.feedback);
  const [saved, setSaved] = useState(false);
  const set = (c: Criterion, patch: Partial<{ score: number; note: string }>) => {
    setSaved(false);
    setScores((all) => ({ ...all, [c]: { score: all[c]?.score ?? 3, note: all[c]?.note ?? '', ...patch } }));
  };
  const complete = CRITERIA.every((c) => scores[c.id]);
  async function save() {
    if (await hook.run(() => interviewApi.score(sessionId, { scores, recommendation, feedback }))) {
      setSaved(true);
      onSaved?.();
    }
  }
  return (
    <form
      className="flex flex-col gap-2 rounded-lg border border-ink-800 bg-ink-950 p-2"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      aria-label={tr("Score the interview")}
    >
      {CRITERIA.map((c) => (
        <fieldset key={c.id} className="grid items-center gap-1.5 sm:grid-cols-[9rem_auto_1fr]">
          <legend className="sr-only">{tr(c.label)}</legend>
          <span className="text-xs text-ink-300" aria-hidden>
            {tr(c.label)}
          </span>
          <span className="flex gap-1" role="radiogroup" aria-label={tr("{0} score", c.label)}>
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={scores[c.id]?.score === n}
                onClick={() => set(c.id, { score: n })}
                className={`h-7 w-7 rounded-md border text-xs tabular-nums transition ${scores[c.id]?.score === n ? 'border-mentor bg-mentor text-ink-950' : 'border-ink-700 hover:border-ink-500'}`}
              >
                {n}
              </button>
            ))}
          </span>
          <input
            value={scores[c.id]?.note ?? ''}
            onChange={(e) => set(c.id, { note: e.target.value })}
            disabled={!scores[c.id]}
            maxLength={1000}
            placeholder={scores[c.id] ? tr("A note (optional)") : tr("Pick a score first")}
            aria-label={tr("{0} note", c.label)}
            className="rounded-lg border border-ink-700 bg-ink-900 px-2 py-1 text-xs disabled:opacity-50"
          />
        </fieldset>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-xs text-ink-300">{tr("Recommendation")}<select value={recommendation ?? ''} onChange={(e) => setRecommendation((e.target.value || null) as Recommendation | null)} className="rounded-lg border border-ink-700 bg-ink-900 px-2 py-1 text-xs">
            <option value="">{tr("Not decided")}</option>
            {RECOMMENDATIONS.map((r) => (
              <option key={r.id} value={r.id}>
                {tr(r.label)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <textarea
        value={feedback}
        onChange={(e) => {
          setSaved(false);
          setFeedback(e.target.value);
        }}
        maxLength={6000}
        rows={3}
        placeholder={tr("Feedback for the student: what went well, what to practise next")}
        aria-label={tr("Feedback")}
        className="rounded-lg border border-ink-700 bg-ink-900 px-2 py-1 text-xs"
      />
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={hook.busy || !Object.keys(scores).length} className="rounded-lg bg-mentor px-3 py-1.5 text-xs font-medium text-ink-950 transition hover:brightness-110 disabled:opacity-50">{tr("Save scores")}</button>
        {saved && <span className="text-xs text-student">{tr("Saved")}</span>}
        <span className="text-[11px] text-ink-500">
          {complete ? tr("The student sees the report once the session has ended.") : tr("Score all four for the full radar chart. You can save a draft now.")}
        </span>
      </div>
    </form>
  );
}

// ── The radar chart: one interview, four scores out of 5 ──
const SIZE = 300;
const C = SIZE / 2;
const R = 92;
// Top, right, bottom, left.
const ANGLES = [-90, 0, 90, 180].map((d) => (d * Math.PI) / 180);
// The mentor blue, one step deeper so it sits in the dark-mode lightness band (checked with the
// dataviz palette validator against the #0b0d12 surface).
const MARK = 'rgb(var(--chart))';
const point = (k: number, value: number) => [C + Math.cos(ANGLES[k]) * (R * value) / 5, C + Math.sin(ANGLES[k]) * (R * value) / 5] as const;

export function RadarChart({ scores }: { scores: Scores }) {
  const tr = useT();
  const [hover, setHover] = useState<number | null>(null);
  const values = CRITERIA.map((c) => scores[c.id]?.score ?? 0);
  const poly = values.map((v, k) => point(k, v).join(',')).join(' ');
  const anchor = (k: number) => (k === 1 ? 'start' : k === 3 ? 'end' : 'middle');
  return (
    <figure className="relative flex flex-col items-center">
      <svg viewBox={`-60 0 ${SIZE + 120} ${SIZE}`} className="w-full max-w-[380px]" role="img" aria-label={tr("Scores: {0}", CRITERIA.map((c, k) => `${c.label} ${values[k] || 'not scored'}`).join(', '))}>
        {/* Rings at 1 to 5, and the four axes: recessive. */}
        {[1, 2, 3, 4, 5].map((n) => (
          <polygon key={n} points={ANGLES.map((_, k) => point(k, n).join(',')).join(' ')} fill="none" className="stroke-ink-800" strokeWidth={n === 5 ? 1.25 : 1} />
        ))}
        {ANGLES.map((_, k) => {
          const [x, y] = point(k, 5);
          return <line key={k} x1={C} y1={C} x2={x} y2={y} className="stroke-ink-800" strokeWidth={1} />;
        })}
        {[1, 3, 5].map((n) => (
          <text key={n} x={C + 4} y={C - (R * n) / 5 + 3} className="fill-ink-500" fontSize={9}>
            {n}
          </text>
        ))}
        <polygon points={poly} fill={MARK} fillOpacity={0.2} stroke={MARK} strokeWidth={2} strokeLinejoin="round" />
        {CRITERIA.map((c, k) => {
          const [lx, ly] = point(k, 6.3);
          return (
            <text key={c.id} x={lx} y={ly + 4} textAnchor={anchor(k)} className="fill-ink-300" fontSize={11}>
              {tr(c.label)}
            </text>
          );
        })}
        {CRITERIA.map((c, k) => {
          const [x, y] = point(k, values[k]);
          return (
            <g key={c.id} onMouseEnter={() => setHover(k)} onMouseLeave={() => setHover(null)}>
              {/* A hit target bigger than the dot. */}
              <circle cx={x} cy={y} r={12} fill="transparent" />
              <circle cx={x} cy={y} r={hover === k ? 5.5 : 4.5} fill={values[k] ? MARK : 'rgb(var(--ink-900))'} className={values[k] ? 'stroke-ink-900' : 'stroke-ink-500'} strokeWidth={2} />
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <div className="pointer-events-none absolute left-1/2 top-2 -translate-x-1/2 rounded-md border border-ink-700 bg-ink-950 px-2 py-1 text-xs shadow-lg">
          <span className="text-ink-300">{tr(CRITERIA[hover].label)}: </span>
          <span className="font-medium text-ink-100">{values[hover] ? `${values[hover]} / 5` : tr("not scored")}</span>
        </div>
      )}
    </figure>
  );
}

const average = (scores: Scores) => {
  const list = CRITERIA.map((c) => scores[c.id]?.score).filter((n): n is number => typeof n === 'number');
  return list.length ? list.reduce((a, b) => a + b, 0) / list.length : null;
};

// The scores: radar, average, recommendation, a row per criterion with its note, and feedback.
// Shared by the mentor's mock interview and the AI interview (redesign phase 5).
export function ScoreSummary({ scores, recommendation, feedback }: { scores: Scores; recommendation: string | null | undefined; feedback?: string | null }) {
  const tr = useT();
  const avg = average(scores);
  const rec = RECOMMENDATIONS.find((r) => r.id === recommendation);
  return (
    <>
      <div className="grid items-center gap-4 xl:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        <RadarChart scores={scores} />
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-baseline gap-3">
            {avg !== null && (
              <p>
                <span className="text-3xl font-semibold tabular-nums">{avg.toFixed(1)}</span>
                <span className="text-sm text-ink-500">{' '}{tr("/ 5 average")}</span>
              </p>
            )}
            {rec && <span className="rounded-full border border-ink-700 px-2.5 py-0.5 text-xs text-ink-100">{tr("Recommendation:")}{' '}{tr(rec.label)}</span>}
          </div>
          <table className="w-full text-sm">
            <caption className="sr-only">{tr("Scores")}</caption>
            <tbody>
              {CRITERIA.map((c) => (
                <tr key={c.id} className="border-t border-ink-800 align-top">
                  <th scope="row" className="whitespace-nowrap py-1.5 pr-3 text-left font-normal text-ink-300">
                    {tr(c.label)}
                  </th>
                  <td className="whitespace-nowrap py-1.5 pr-3 tabular-nums">{scores[c.id] ? `${scores[c.id]!.score} / 5` : <span className="text-ink-500">—</span>}</td>
                  <td className="py-1.5 text-xs text-ink-300">{tr(scores[c.id]?.note)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {feedback && (
        <div>
          <h4 className="text-xs font-medium uppercase tracking-wider text-ink-500">{tr("Feedback")}</h4>
          <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">{feedback}</p>
        </div>
      )}
    </>
  );
}

// ── The report, after the session ──
export function InterviewReport({ session: s }: { session: Session }) {
  const tr = useT();
  const hook = useInterview(s.id);
  const { state, error } = hook;
  const [editing, setEditing] = useState(false);
  if (error && !state) return <p role="alert" className="text-sm text-red-300">{tr(error)}</p>;
  if (!state) return <p className="text-sm text-ink-500">{tr("Loading the interview…")}</p>;
  const i = state.interview;
  if (!i) return <p className="text-sm text-ink-300">{tr("This session had no mock interview.")}</p>;
  const isMentor = s.myRole === 'mentor';
  if (!isMentor && !state.reportReady) {
    return <p className="text-sm text-ink-300">{s.mentor.fullName}{' '}{tr("has not scored the interview yet. The report appears here when they do.")}</p>;
  }
  const scores = i.scores ?? {};
  const took = i.revealedAt && i.finishedAt ? mmss(new Date(i.finishedAt).getTime() - new Date(i.revealedAt).getTime()) : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <h3 className="text-lg font-semibold">{i.title}</h3>
          {i.difficulty && <DifficultyTag difficulty={i.difficulty} />}
          <TopicTags topics={i.topics} />
        </div>
        <p className="text-xs text-ink-500">
          {i.revealedAt ? tr("{0} min allowed{1}", i.minutes, took ? ` · took ${took}` : '') : tr("The problem was never revealed.")}
        </p>
        <details className="text-sm">
          <summary className="cursor-pointer text-xs text-ink-300">{tr("The problem")}</summary>
          <div className="mt-1">
            <Prompt text={i.prompt} />
          </div>
        </details>
        {isMentor && i.interviewerNotes && <Notes text={i.interviewerNotes} />}
      </div>

      {i.scoredAt ? (
        <>
          <ScoreSummary scores={scores} recommendation={i.recommendation} feedback={i.feedback} />
        </>
      ) : (
        <p className="text-sm text-ink-300">{tr("Not scored yet.")}{isMentor && state.canScore ? tr(" Score it below; the student sees the report as soon as you save.") : ''}</p>
      )}

      {isMentor && state.canScore && (
        <div className="flex flex-col gap-2">
          {i.scoredAt && !editing ? (
            <button onClick={() => setEditing(true)} className="self-start rounded-lg border border-ink-700 px-2.5 py-1 text-xs hover:border-ink-500">{tr("Edit the scores")}</button>
          ) : (
            <Rubric sessionId={s.id} interview={i} hook={hook} onSaved={() => setEditing(false)} />
          )}
          {error && <p role="alert" className="text-xs text-red-300">{tr(error)}</p>}
        </div>
      )}
    </div>
  );
}

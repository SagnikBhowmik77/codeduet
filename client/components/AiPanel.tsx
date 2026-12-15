'use client';

import { useState } from 'react';
import type { AiNote, ComplexityAnswer, ExplainAnswer, HintAnswer, Session } from '@/lib/api';
import { HINT_LEVELS, type AiHelp } from '@/lib/assist';
import { PANEL, PanelHeader, SMALL_BUTTON } from './CodeTools';
import { useT } from '@/lib/i18n';

// AI help beside the code (step 9E): hints for the student (while the mentor allows them), an
// explanation of the selected code, and a Big-O estimate. Every answer is shown to both people.

export type CodeTarget = { code: string; fileName: string; lines: number; selection: boolean };

const KIND = {
  hint: { icon: '💡', label: 'Hint' },
  explain: { icon: '📖', label: 'Explanation' },
  complexity: { icon: '⏱', label: 'Big-O' },
} as const;

export function AiPanel({
  session: s,
  ai,
  live,
  target,
  onClose,
}: {
  session: Session;
  ai: AiHelp;
  live: boolean;
  // What "Explain" and "Big-O" look at: the selection, or else the open file.
  target: () => CodeTarget | null;
  onClose: () => void;
}) {
  const tr = useT();
  const [level, setLevel] = useState(1);
  const [question, setQuestion] = useState('');
  const st = ai.state;
  const isMentor = s.myRole === 'mentor';
  const now = target();
  const busy = ai.asking !== null;
  const nameOf = (id: string | null) => (id === s.mentor.id ? s.mentor.fullName : id && id === s.student?.id ? s.student.fullName : 'Someone');
  const notes = [...(st?.items ?? [])].reverse();

  return (
    <aside className={PANEL} aria-label={tr("AI help")}>
      <PanelHeader title={tr("AI help")} onClose={onClose}>
        {st && (
          <span className="text-[11px] text-ink-500" title={tr("AI answers this session may still ask for")}>
            {st.limit - st.used}{' '}{tr("left")}</span>
        )}
      </PanelHeader>
      <div className="flex-1 overflow-y-auto p-2">
        {ai.loadError && <p role="alert" className="p-1 text-xs text-red-300">{tr(ai.loadError)}</p>}
        {st && !st.aiConfigured && <p className="p-1 text-xs text-ink-300">{tr("AI help is not set up on this server yet.")}</p>}
        {st?.aiConfigured && (
          <div className="mb-2 flex flex-col gap-2">
            {live && (
              <section className="flex flex-col gap-1.5 rounded-md border border-ink-800 bg-ink-900 p-2" aria-label={tr("Ask for a hint")}>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-medium text-ink-300">{tr("💡 Hint")}</span>
                  <span className={`ml-auto rounded px-1.5 text-[10px] ${st.hints ? 'bg-student-soft text-student' : 'bg-ink-800 text-ink-500'}`}>
                    {st.hints ? tr("Hints on") : tr("Hints off")}
                  </span>
                </div>
                {st.canHint ? (
                  <>
                    <div className="flex rounded border border-ink-800 bg-ink-950 p-0.5" role="radiogroup" aria-label={tr("How much help")}>
                      {HINT_LEVELS.map((h) => (
                        <button
                          key={h.level}
                          role="radio"
                          aria-checked={level === h.level}
                          title={h.title}
                          onClick={() => setLevel(h.level)}
                          className={`flex-1 rounded px-1 py-0.5 text-[11px] ${level === h.level ? 'bg-ink-700 text-ink-100' : 'text-ink-500 hover:text-ink-300'}`}
                        >
                          {tr(h.label)}
                        </button>
                      ))}
                    </div>
                    <input
                      value={question}
                      onChange={(e) => setQuestion(e.target.value)}
                      maxLength={500}
                      placeholder={tr("What are you stuck on? (optional)")}
                      aria-label={tr("Your question")}
                      className="rounded border border-ink-700 bg-ink-950 px-1.5 py-1 text-xs text-ink-100 outline-none focus:border-mentor"
                    />
                    <button
                      onClick={async () => {
                        if (await ai.hint(level, question.trim())) setQuestion('');
                      }}
                      disabled={busy}
                      className="self-end rounded bg-mentor px-2 py-0.5 text-[11px] font-medium text-ink-950 disabled:opacity-50"
                    >
                      {ai.asking === 'hint' ? tr("Thinking…") : tr("Get a hint")}
                    </button>
                    <p className="text-[10px] leading-snug text-ink-500">
                      {isMentor ? tr("You can always ask. The student can ask while hints are on (toolbar).") : tr("A hint points the way; it never writes the code for you.")}
                    </p>
                  </>
                ) : (
                  <p className="text-[11px] text-ink-500">{tr("Your mentor has hints turned off. Explain and Big-O still work.")}</p>
                )}
              </section>
            )}

            <section className="flex flex-col gap-1.5 rounded-md border border-ink-800 bg-ink-900 p-2" aria-label={tr("About the code")}>
              <p className="text-[11px] text-ink-500">
                {now
                  ? now.selection
                    ? tr("The selection: {0} line{1} of {2}", now.lines, now.lines === 1 ? '' : 's', now.fileName)
                    : tr("All of {0} (select some lines to ask about those)", now.fileName)
                  : tr("Open the code to ask about it.")}
              </p>
              <div className="flex gap-1.5">
                <button
                  className={`${SMALL_BUTTON} flex-1`}
                  disabled={busy || !now || !now.code.trim()}
                  onClick={() => now && void ai.explain(now.code, now.fileName)}
                  title={tr("What this code does, step by step")}
                >
                  {ai.asking === 'explain' ? tr("Explaining…") : tr("📖 Explain")}
                </button>
                <button
                  className={`${SMALL_BUTTON} flex-1`}
                  disabled={busy || !now || !now.code.trim()}
                  onClick={() => now && void ai.complexity(now.code, now.fileName)}
                  title={tr("Time and space complexity, and the slowest part")}
                >
                  {ai.asking === 'complexity' ? tr("Working it out…") : tr("⏱ Big-O")}
                </button>
              </div>
            </section>
            {ai.error && (
              <p className="flex items-start gap-1 text-[11px] text-red-300" role="alert">
                {tr(ai.error)}
                <button onClick={ai.clearError} className="ml-auto text-ink-500 hover:text-ink-300" aria-label={tr("Dismiss")}>
                  ✕
                </button>
              </p>
            )}
          </div>
        )}

        {st && notes.length === 0 && <p className="p-1 text-xs text-ink-500">{tr("No AI answers yet in this session.")}</p>}
        <ol className="flex flex-col gap-2">
          {notes.map((n) => (
            <li key={n.id}>
              <NoteCard note={n} who={nameOf(n.requestedById)} />
            </li>
          ))}
        </ol>
        {st?.aiConfigured && (
          <p className="mt-3 text-[10px] leading-snug text-ink-500">{tr("Answers by Google Gemini (free tier); the code (and, for hints, the recent chat) is sent to Google. AI can be wrong.")}</p>
        )}
      </div>
    </aside>
  );
}

function NoteCard({ note: n, who }: { note: AiNote; who: string }) {
  const tr = useT();
  const k = KIND[n.kind];
  const time = new Date(n.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return (
    <article className="flex flex-col gap-1.5 rounded-md border border-ink-800 p-2 text-xs">
      <header className="flex flex-wrap items-baseline gap-x-1.5 text-[11px] text-ink-500">
        <span className="font-medium text-ink-300">
          {k.icon} {tr(k.label)}
          {n.kind === 'hint' && ` · ${HINT_LEVELS[((n.answer as HintAnswer).level ?? 1) - 1]?.label.toLowerCase()}`}
        </span>
        <span>{tr("for")}{' '}{who} · {time}
        </span>
        {n.fileName && <span className="truncate">· {n.fileName}</span>}
      </header>
      {n.question && <p className="italic text-ink-300">“{n.question}”</p>}
      {n.kind === 'hint' && <HintView a={n.answer as HintAnswer} />}
      {n.kind === 'explain' && <ExplainView a={n.answer as ExplainAnswer} />}
      {n.kind === 'complexity' && <ComplexityView a={n.answer as ComplexityAnswer} />}
      {n.code && n.kind !== 'hint' && (
        <details className="text-[11px] text-ink-500">
          <summary className="cursor-pointer hover:text-ink-300">{tr("The code it looked at")}</summary>
          <pre className="mt-1 max-h-40 overflow-auto rounded bg-ink-900 p-1.5 font-mono text-[11px] text-ink-300">{n.code}</pre>
        </details>
      )}
    </article>
  );
}

function HintView({ a }: { a: HintAnswer }) {
  const tr = useT();
  return (
    <>
      <p className="leading-relaxed text-ink-100">{a.hint}</p>
      {a.question && <p className="text-ink-300">{tr("Ask yourself:")}{' '}{a.question}</p>}
    </>
  );
}

function ExplainView({ a }: { a: ExplainAnswer }) {
  const tr = useT();
  return (
    <>
      <p className="leading-relaxed text-ink-100">{a.summary}</p>
      {a.steps.length > 0 && (
        <ol className="list-decimal space-y-0.5 pl-4 text-ink-300">
          {a.steps.map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ol>
      )}
      {a.watchOut.length > 0 && (
        <div className="rounded bg-amber-400/10 p-1.5 text-amber-200">
          <p className="text-[10px] font-medium uppercase tracking-wider">{tr("Watch out")}</p>
          <ul className="list-disc pl-4">
            {a.watchOut.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function ComplexityView({ a }: { a: ComplexityAnswer }) {
  const tr = useT();
  return (
    <>
      <div className="flex gap-2">
        <span className="rounded bg-ink-900 px-2 py-1">
          <span className="block text-[10px] uppercase tracking-wider text-ink-500">{tr("Time")}</span>
          <span className="font-mono text-sm text-ink-100">{a.time}</span>
        </span>
        <span className="rounded bg-ink-900 px-2 py-1">
          <span className="block text-[10px] uppercase tracking-wider text-ink-500">{tr("Space")}</span>
          <span className="font-mono text-sm text-ink-100">{a.space}</span>
        </span>
      </div>
      {a.reasoning.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-4 text-ink-300">
          {a.reasoning.map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ul>
      )}
      {a.bottleneck && <p className="text-ink-300">{tr("Slowest part:")}{' '}{a.bottleneck}</p>}
      {a.better && <p className="rounded bg-student-soft/40 p-1.5 text-student">{tr("Faster:")}{' '}{a.better}</p>}
    </>
  );
}

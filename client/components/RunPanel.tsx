'use client';

import { useEffect, useRef, useState } from 'react';
import type { Session } from '@/lib/api';
import { languageLabel } from '@/lib/format';
import type { OutputLine, RunResult, RunState } from '@/lib/run';
import { useT } from '@/lib/i18n';

// The output of the latest run, shared by both people, plus the input lines a program reads
// (input() in Python, prompt() / readline() in JavaScript).

const STATUS: Record<RunResult['status'], { label: string; className: string }> = {
  ok: { label: 'Finished', className: 'bg-student-soft text-student' },
  error: { label: 'Error', className: 'bg-red-400/15 text-red-300' },
  timeout: { label: 'Timed out', className: 'bg-amber-400/15 text-amber-300' },
  stopped: { label: 'Stopped', className: 'bg-ink-800 text-ink-300' },
};

export function RunPanel({
  session: s,
  meId,
  state,
  stdin,
  onStdin,
  onClear,
  readsInput = true,
}: {
  session: Session;
  meId: string;
  state: RunState;
  stdin: string;
  onStdin: (v: string) => void;
  onClear: () => void;
  readsInput?: boolean; // false for languages that read no input (SQL): no Input box
}) {
  const tr = useT();
  const [showInput, setShowInput] = useState(stdin.length > 0);
  const nameOf = (id: string) =>
    id === meId ? 'you' : id === s.mentor.id ? s.mentor.fullName : s.student?.id === id ? s.student.fullName : 'someone';

  const own = state.phase !== null;
  const lines: OutputLine[] | null = own ? state.live : state.result?.output ?? null;
  const box = useRef<HTMLDivElement>(null);

  // Keep the newest line in view while output arrives.
  useEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);

  // Idle: the empty output box below says what to do, so the heading stays quiet.
  let heading: React.ReactNode = lines === null ? null : <span className="text-ink-500">{tr("Run the code to see its output here (Ctrl+Enter in the editor).")}</span>;
  if (state.phase === 'loading') heading = <span className="text-amber-300">{tr("Starting Python… the first run downloads about 10 MB.")}</span>;
  else if (state.phase === 'running') heading = <span className="text-mentor">{tr("Running…")}</span>;
  else if (state.othersRun) {
    const who = nameOf(state.othersRun.by);
    heading = (
      <span className="text-mentor">
        {who.charAt(0).toUpperCase() + who.slice(1)}{' '}{tr("is running the")}{' '}{languageLabel[state.othersRun.language]}{' '}{tr("code…")}</span>
    );
  } else if (state.result) heading = <ResultLine result={state.result} who={nameOf(state.result.by)} />;

  const inputLines = stdin.replace(/\n$/, '') ? stdin.replace(/\n$/, '').split('\n').length : 0;

  return (
    <section aria-label={tr("Run output")} className="flex shrink-0 flex-col overflow-hidden rounded-xl border border-line bg-ink-950">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-1.5 text-xs">
        <h3 className="font-medium uppercase tracking-wider text-ink-500">{tr("Output")}</h3>
        <span className="min-w-0 flex-1 truncate" aria-live="polite">
          {heading}
        </span>
        {readsInput && <button
          onClick={() => setShowInput((v) => !v)}
          aria-expanded={showInput}
          title={tr("Lines your program reads from standard input (input(), scanf, cin, io.read)")}
          className={`rounded-md border px-2 py-0.5 transition ${showInput ? 'border-mentor text-mentor' : 'border-ink-700 hover:border-ink-500'}`}
        >{tr("Input")}{inputLines ? ` (${inputLines})` : ''}
        </button>}
        {!own && state.result && (
          <button onClick={onClear} className="rounded-md border border-ink-700 px-2 py-0.5 transition hover:border-ink-500">{tr("Clear")}</button>
        )}
      </div>
      <div className="flex flex-col md:flex-row">
        <div ref={box} className="h-40 min-w-0 flex-1 overflow-auto px-3 py-2 font-mono text-[13px] leading-5" role="log" aria-label={tr("Program output")}>
          {lines === null && state.phase !== 'running' && state.phase !== 'loading' && !state.othersRun && (
            <p className="flex h-full items-center justify-center gap-2 font-sans text-xs text-ink-500">
              <span aria-hidden="true" className="font-mono text-ink-700">$</span>
              {tr("Nothing has run yet.")} <kbd className="kbd">Ctrl + Enter</kbd>
            </p>
          )}
          {lines !== null && lines.length === 0 && !own && <p className="text-ink-500">{tr("No output.")}</p>}
          {lines?.map((l, i) => (
            <pre key={i} className={`whitespace-pre-wrap break-words font-mono ${l.stream === 'err' ? 'text-red-300' : 'text-ink-100'}`}>
              {l.text || ' '}
            </pre>
          ))}
          {!own && state.result?.truncated && <p className="mt-1 text-xs text-ink-500">{tr("Output was cut short.")}</p>}
        </div>
        {readsInput && showInput && (
          <label className="flex w-full flex-col gap-1 border-t border-ink-800 p-2 text-xs text-ink-500 md:w-56 md:border-l md:border-t-0">{tr("Input, one line per read")}<textarea
              value={stdin}
              onChange={(e) => onStdin(e.target.value)}
              placeholder={tr("Ravi\n42")}
              spellCheck={false}
              className="h-28 resize-none rounded-md border border-ink-700 bg-ink-900 p-2 font-mono text-[13px] text-ink-100 outline-none focus:border-mentor"
            />
          </label>
        )}
      </div>
    </section>
  );
}

function ResultLine({ result, who }: { result: RunResult; who: string }) {
  const tr = useT();
  const st = STATUS[result.status];
  const time = result.durationMs < 1000 ? `${result.durationMs} ms` : `${(result.durationMs / 1000).toFixed(1)} s`;
  return (
    <span className="flex items-center gap-2 text-ink-300">
      <span className={`rounded-full px-2 py-0.5 text-[11px] ${st.className}`}>{tr(st.label)}</span>
      <span className="truncate">
        {languageLabel[result.language]}{' '}{tr("· run by")}{' '}{who} · {time}
      </span>
    </span>
  );
}

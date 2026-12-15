'use client';

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Session } from '@/lib/api';
import { colorize } from '@/lib/monaco';
import type { Frame, HeapObject, Step, Trace, TraceState, Value } from '@/lib/trace';
import { useT } from '@/lib/i18n';

// Step-through (step 9F), in the style of Python Tutor: the code with an arrow at the line about
// to run (and a faint one at the line just run), the call stack with each frame's variables, the
// objects they point to (with arrows, so two names for one list show as two arrows to it), and
// what the program has printed so far. Both people follow the same step unless one turns
// "Follow" off.

const SPEEDS = [
  { ms: 1000, label: 'Slow' },
  { ms: 450, label: 'Normal' },
  { ms: 120, label: 'Fast' },
];
const LANGUAGE_LABEL = { javascript: 'JavaScript', python: 'Python' } as const;

const hue = (id: number) => (id * 67) % 360;
const refColor = (id: number) => `hsl(${hue(id)} 75% 68%)`;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function StepThrough({ session: s, state: t, onClose }: { session: Session; state: TraceState; onClose: () => void }) {
  const tr = useT();
  const trace = t.trace as Trace;
  const total = trace.steps.length;
  const at = Math.min(t.step, total - 1);
  const step = trace.steps[at];
  const prev = at > 0 ? trace.steps[at - 1] : null;
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(SPEEDS[1].ms);
  const [hover, setHover] = useState<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const nameOf = (id: string) => (id === s.mentor.id ? s.mentor.fullName : id === s.student?.id ? s.student.fullName : 'Someone');
  const go = (n: number) => t.goTo(Math.max(0, Math.min(total - 1, n)));

  // Play: one step every `speed` ms until the end.
  useEffect(() => {
    if (!playing) return;
    if (at >= total - 1) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => t.goTo(at + 1), speed);
    return () => clearTimeout(timer);
  }, [playing, at, total, speed, t]);

  useEffect(() => {
    rootRef.current?.focus();
  }, []);

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, select, button')) return;
    if (e.key === 'ArrowRight') go(at + 1);
    else if (e.key === 'ArrowLeft') go(at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(total - 1);
    else if (e.key === 'Escape') onClose();
    else return;
    e.preventDefault();
  };

  const file = trace.files[step.f] ?? trace.files[trace.entry];
  const last = at === total - 1;
  const top = step.s[step.s.length - 1];

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      onKeyDown={onKey}
      className="absolute inset-0 z-40 flex min-h-0 flex-col gap-2 rounded-lg bg-ink-900 outline-none"
      role="region"
      aria-label={tr("Step-through")}
    >
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="text-xs font-medium uppercase tracking-wider text-ink-500">{tr("Step-through")}</h2>
        <span className="text-[11px] text-ink-500">
          {tr(LANGUAGE_LABEL[trace.language])}
          {t.meta ? tr(" · traced by {0}", nameOf(t.meta.by)) : tr(" · only on this screen")}
        </span>
        {t.meta && (
          <label className="flex items-center gap-1 text-[11px] text-ink-300" title={tr("Move together: when either of you steps, the other one's view moves too")}>
            <input type="checkbox" checked={t.follow} onChange={(e) => t.setFollow(e.target.checked)} className="accent-mentor" />{tr("Follow together")}</label>
        )}
        {t.note && <span className="text-[11px] text-amber-300">{tr(t.note)}</span>}
        <button onClick={onClose} className="ml-auto rounded-lg border border-ink-700 px-2.5 py-1 text-xs hover:border-ink-500" title={tr("Back to the editor (Esc)")}>{tr("✕ Back to the code")}</button>
      </header>

      <Controls
        at={at}
        total={total}
        playing={playing}
        speed={speed}
        onGo={go}
        onPlay={() => setPlaying((p) => !p && at < total - 1)}
        onSpeed={setSpeed}
      />

      <p className={`rounded-md px-2 py-1 text-xs ${step.e === 'exception' ? 'bg-red-500/10 text-red-300' : 'bg-ink-950 text-ink-300'}`} aria-live="polite">
        {describeStep(step, top, last, trace)}
      </p>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <CodePane trace={trace} file={file} fileIndex={step.f} step={step} prev={prev} />
        <Memory step={step} prev={prev} hover={hover} onHover={setHover} />
      </div>

      <Output trace={trace} step={step} last={last} />
    </div>
  );
}

function describeStep(step: Step, top: Frame, last: boolean, trace: Trace) {
  const where = trace.files.length > 1 ? ` of ${trace.files[step.f]?.name}` : '';
  if (step.e === 'exception') return `⚠ ${step.x ?? 'An error was thrown'} (line ${step.l}${where})`;
  if (step.e === 'call') return `Calling ${top.n}(${top.v.map(([n, v]) => `${n} = ${short(v, step)}`).join(', ')})`;
  if (step.e === 'return' && step.s.length === 1 && (top.n === 'Global' || top.r === undefined)) {
    if (last && trace.status === 'error') return 'The program stopped with an error.';
    return last ? 'The program has finished.' : `Line ${step.l}${where}`;
  }
  if (step.e === 'return') return `${top.n} returns ${top.r ? short(top.r, step) : 'nothing'}`;
  return `Next: line ${step.l}${where}`;
}

// A value as one short piece of text (for captions).
function short(v: Value, step: Step): string {
  if ('p' in v) return v.p;
  const obj = step.h.find(([id]) => id === v.r)?.[1];
  if (!obj) return '…';
  if (obj.k === 'function') return obj.t;
  const n = (obj.i?.length ?? obj.e?.length ?? obj.a?.length ?? 0) + (obj.more ?? 0);
  return `${obj.t} (${n} item${n === 1 ? '' : 's'})`;
}

function Controls({
  at,
  total,
  playing,
  speed,
  onGo,
  onPlay,
  onSpeed,
}: {
  at: number;
  total: number;
  playing: boolean;
  speed: number;
  onGo: (n: number) => void;
  onPlay: () => void;
  onSpeed: (ms: number) => void;
}) {
  const tr = useT();
  const btn = 'rounded-md border border-ink-700 px-2 py-0.5 text-xs transition hover:border-ink-500 disabled:opacity-40';
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={tr("Step controls")}>
      <button className={btn} onClick={() => onGo(0)} disabled={at === 0} title={tr("First step (Home)")}>
        ⏮
      </button>
      <button className={btn} onClick={() => onGo(at - 1)} disabled={at === 0} title={tr("Back one step (←)")}>{tr("◀ Back")}</button>
      <button className={`${btn} min-w-16 ${playing ? 'border-mentor text-mentor' : ''}`} onClick={onPlay} disabled={!playing && at >= total - 1} aria-pressed={playing}>
        {playing ? tr("⏸ Pause") : tr("▷ Play")}
      </button>
      <button className={`${btn} border-student/60 text-student`} onClick={() => onGo(at + 1)} disabled={at >= total - 1} title={tr("Forward one step (→)")}>{tr("Next ▶")}</button>
      <button className={btn} onClick={() => onGo(total - 1)} disabled={at >= total - 1} title={tr("Last step (End)")}>
        ⏭
      </button>
      <input
        type="range"
        min={0}
        max={total - 1}
        value={at}
        onChange={(e) => onGo(Number(e.target.value))}
        aria-label={tr("Step")}
        className="mx-1 min-w-24 flex-1 accent-mentor"
      />
      <span className="text-xs tabular-nums text-ink-300">{tr("Step")}{' '}{at + 1}{' '}{tr("of")}{' '}{total}
      </span>
      <select value={speed} onChange={(e) => onSpeed(Number(e.target.value))} aria-label={tr("Play speed")} className="rounded border border-ink-700 bg-ink-950 px-1 py-0.5 text-[11px] text-ink-300">
        {SPEEDS.map((sp) => (
          <option key={sp.ms} value={sp.ms}>
            {tr(sp.label)}
          </option>
        ))}
      </select>
    </div>
  );
}

// ── The code, with the arrows ──

function useColoredLines(code: string, language: string) {
  const [lines, setLines] = useState<string[] | null>(null);
  useEffect(() => {
    let alive = true;
    setLines(null);
    void colorize(code, language).then((html) => {
      if (alive && html) setLines(html.split(/<br\s*\/?>/i));
    });
    return () => {
      alive = false;
    };
  }, [code, language]);
  return lines;
}

function CodePane({ trace, file, fileIndex, step, prev }: { trace: Trace; file: { name: string; content: string }; fileIndex: number; step: Step; prev: Step | null }) {
  const tr = useT();
  const plain = useMemo(() => file.content.split('\n'), [file.content]);
  const colored = useColoredLines(file.content, trace.language);
  const current = step.l;
  const before = prev && prev.f === fileIndex && prev.l !== current ? prev.l : null;
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scrollRef.current?.querySelector<HTMLElement>('[data-current="true"]');
    if (el) el.scrollIntoView({ block: 'nearest' });
  }, [current, fileIndex]);

  return (
    <section className="flex min-h-[12rem] min-w-0 flex-col overflow-hidden rounded-lg border border-ink-800 bg-ink-950" aria-label={tr("Code")}>
      <div className="flex items-center gap-2 border-b border-ink-800 px-2 py-1 text-[11px] text-ink-500">
        <span className="font-mono text-ink-300">{file.name}</span>
        <span className="ml-auto flex items-center gap-2">
          <span><span className="text-student">➜</span>{' '}{tr("next to run")}</span>
          <span><span className="text-ink-500">➜</span>{' '}{tr("just ran")}</span>
        </span>
      </div>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto py-1 font-mono text-[12.5px] leading-5">
        {plain.map((text, i) => {
          const n = i + 1;
          const isCurrent = n === current;
          const isBefore = n === before;
          return (
            <div key={i} data-current={isCurrent} className={`flex whitespace-pre ${isCurrent ? 'bg-student/10' : ''}`}>
              <span className={`w-5 shrink-0 select-none text-center ${isCurrent ? 'text-student' : 'text-ink-500'}`} aria-hidden>
                {isCurrent ? '➜' : isBefore ? <span className="text-ink-500">➜</span> : ''}
              </span>
              <span className={`w-8 shrink-0 select-none pr-2 text-right ${isCurrent ? 'text-ink-100' : 'text-ink-500'}`}>{n}</span>
              {colored?.[i] !== undefined ? (
                <span className="pr-4" dangerouslySetInnerHTML={{ __html: colored[i] || ' ' }} />
              ) : (
                <span className="pr-4 text-ink-100">{text || ' '}</span>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

// ── Frames and objects, with arrows from each reference to its object ──

function Memory({ step, prev, hover, onHover }: { step: Step; prev: Step | null; hover: number | null; onHover: (id: number | null) => void }) {
  const tr = useT();
  const heap = useMemo(() => new Map(step.h), [step]);
  const prevHeap = useMemo(() => new Map(prev?.h ?? []), [prev]);
  const changedObjects = useMemo(() => {
    const ids = new Set<number>();
    if (!prev) return ids;
    for (const [id, obj] of step.h) if (!same(obj, prevHeap.get(id))) ids.add(id);
    return ids;
  }, [step, prev, prevHeap]);
  const contentRef = useRef<HTMLDivElement>(null);
  const [paths, setPaths] = useState<{ d: string; id: number }[]>([]);
  const marker = useId().replace(/:/g, '');

  useLayoutEffect(() => {
    const box = contentRef.current;
    if (!box) return;
    const compute = () => {
      const base = box.getBoundingClientRect();
      const out: { d: string; id: number }[] = [];
      box.querySelectorAll<HTMLElement>('[data-ref]').forEach((el) => {
        const id = Number(el.dataset.ref);
        const target = box.querySelector<HTMLElement>(`[data-obj="${id}"]`);
        if (!target) return;
        const a = el.getBoundingClientRect();
        const b = target.getBoundingClientRect();
        const x1 = a.right - base.left;
        const y1 = a.top + a.height / 2 - base.top;
        const x2 = b.left - base.left;
        const y2 = b.top + 12 - base.top;
        // An object to the left (a list pointing back at an earlier one) loops round its left side.
        const bend = x2 > x1 + 20 ? Math.max(30, (x2 - x1) / 2) : 60;
        out.push({ d: `M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2 - 2},${y2}`, id });
      });
      setPaths(out);
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(box);
    return () => ro.disconnect();
  }, [step]);

  // Objects in the order they first appear in the frames (outermost first), then any others.
  const order = useMemo(() => {
    const seen: number[] = [];
    const visit = (v: Value | undefined) => {
      if (!v || !('r' in v) || seen.includes(v.r) || !heap.has(v.r)) return;
      seen.push(v.r);
      const obj = heap.get(v.r)!;
      obj.i?.forEach(visit);
      obj.e?.forEach(([k, x]) => {
        visit(k);
        visit(x);
      });
      obj.a?.forEach(([, x]) => visit(x));
    };
    for (const fr of step.s) {
      fr.v.forEach(([, v]) => visit(v));
      visit(fr.r);
    }
    for (const [id] of step.h) if (!seen.includes(id)) seen.push(id);
    return seen;
  }, [step, heap]);

  return (
    <section className="min-h-[12rem] min-w-0 overflow-auto rounded-lg border border-ink-800 bg-ink-950" aria-label={tr("Variables and objects")}>
      <div ref={contentRef} className="relative grid min-w-max grid-cols-[auto_auto] gap-x-12 p-2">
        <div className="flex flex-col gap-2">
          <h3 className="text-[10px] font-medium uppercase tracking-wider text-ink-500">{tr("Frames")}</h3>
          {step.s.map((fr, i) => (
            <FrameBox
              key={i}
              frame={fr}
              top={i === step.s.length - 1}
              prevFrame={prev?.s[i]?.n === fr.n ? prev.s[i] : undefined}
              heap={heap}
              onHover={onHover}
            />
          ))}
        </div>
        <div className="flex flex-col gap-2">
          <h3 className="text-[10px] font-medium uppercase tracking-wider text-ink-500">{tr("Objects")}</h3>
          {order.length === 0 && <p className="text-[11px] text-ink-500">{tr("None yet")}</p>}
          {order.map((id) => (
            <ObjectBox key={id} id={id} obj={heap.get(id)!} changed={changedObjects.has(id)} hot={hover === id} onHover={onHover} />
          ))}
        </div>
        <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" aria-hidden>
          {paths.map((p, i) => {
            const faded = hover !== null && hover !== p.id;
            return (
              <g key={i} opacity={faded ? 0.25 : 0.9}>
                <defs>
                  <marker id={`arrow-${marker}-${i}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                    <path d="M0,0 L8,4 L0,8 z" fill={refColor(p.id)} />
                  </marker>
                </defs>
                <path d={p.d} fill="none" stroke={refColor(p.id)} strokeWidth={hover === p.id ? 2.2 : 1.3} markerEnd={`url(#arrow-${marker}-${i})`} />
              </g>
            );
          })}
        </svg>
      </div>
    </section>
  );
}

function ValueView({ v, heap, onHover }: { v: Value; heap: Map<number, HeapObject>; onHover: (id: number | null) => void }) {
  const tr = useT();
  if ('p' in v) return <span className="font-mono text-ink-100">{v.p}</span>;
  const obj = heap.get(v.r);
  return (
    <span
      data-ref={v.r}
      onMouseEnter={() => onHover(v.r)}
      onMouseLeave={() => onHover(null)}
      className="inline-flex items-center rounded px-1 font-mono text-[11px]"
      style={{ color: refColor(v.r), background: `hsl(${hue(v.r)} 60% 50% / 0.12)` }}
      title={obj ? tr("{0} — the arrow shows which object", obj.t) : tr("An object not shown (too many objects)")}
    >
      ●
    </span>
  );
}

function FrameBox({
  frame: fr,
  top,
  prevFrame,
  heap,
  onHover,
}: {
  frame: Frame;
  top: boolean;
  prevFrame?: Frame;
  heap: Map<number, HeapObject>;
  onHover: (id: number | null) => void;
}) {
  const tr = useT();
  const before = new Map(prevFrame?.v ?? []);
  return (
    <div className={`min-w-40 rounded-md border ${top ? 'border-student/60 bg-student/5' : 'border-ink-800 bg-ink-900'}`}>
      <div className={`border-b px-2 py-0.5 text-[11px] font-medium ${top ? 'border-student/30 text-student' : 'border-ink-800 text-ink-300'}`}>
        {fr.n}
        <span className="ml-1 font-normal text-ink-500">{tr("line")}{' '}{fr.l}</span>
      </div>
      <table className="w-full text-xs">
        <tbody>
          {fr.v.length === 0 && !fr.r && (
            <tr>
              <td className="px-2 py-0.5 text-[11px] text-ink-500">{tr("no variables yet")}</td>
            </tr>
          )}
          {fr.v.map(([name, v]) => {
            const changed = prevFrame !== undefined && !same(before.get(name), v);
            return (
              <tr key={name} className={changed ? 'bg-amber-400/10' : ''}>
                <td className="py-0.5 pl-2 pr-3 text-right font-mono text-ink-300">{name}</td>
                <td className="py-0.5 pr-2">
                  <ValueView v={v} heap={heap} onHover={onHover} />
                </td>
              </tr>
            );
          })}
          {fr.r && (
            <tr className="bg-student/10">
              <td className="py-0.5 pl-2 pr-3 text-right text-[11px] text-student">{tr("returns")}</td>
              <td className="py-0.5 pr-2">
                <ValueView v={fr.r} heap={heap} onHover={onHover} />
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function ObjectBox({ id, obj, changed, hot, onHover }: { id: number; obj: HeapObject; changed: boolean; hot: boolean; onHover: (id: number | null) => void }) {
  const tr = useT();
  const heapless = new Map<number, HeapObject>(); // nested references draw arrows; their targets are their own boxes
  const cell = 'border-ink-700 px-1.5 py-0.5 font-mono text-[11px]';
  return (
    <div
      data-obj={id}
      onMouseEnter={() => onHover(id)}
      onMouseLeave={() => onHover(null)}
      className={`w-max max-w-[22rem] rounded-md border bg-ink-900 ${changed ? 'border-amber-400/70' : 'border-ink-800'} ${hot ? 'ring-1 ring-offset-0' : ''}`}
      style={hot ? { boxShadow: `0 0 0 1px ${refColor(id)}` } : undefined}
    >
      <div className="px-2 py-0.5 text-[10px] uppercase tracking-wider" style={{ color: refColor(id) }}>
        {obj.k === 'function' ? 'function' : obj.t}
      </div>
      {obj.k === 'function' && <div className="px-2 pb-1 font-mono text-[11px] text-ink-100">{obj.t}</div>}
      {obj.i && (
        <div className="flex flex-wrap px-1 pb-1">
          {obj.i.length === 0 && <span className="px-1 text-[11px] text-ink-500">{tr("empty")}</span>}
          {obj.i.map((v, i) => (
            <div key={i} className={`border ${cell} -ml-px flex flex-col items-center`}>
              {obj.k !== 'set' && <span className="text-[9px] text-ink-500">{i}</span>}
              <ValueView v={v} heap={heapless} onHover={onHover} />
            </div>
          ))}
          {obj.more ? <span className="self-end px-1 text-[10px] text-ink-500">+{obj.more}{' '}{tr("more")}</span> : null}
        </div>
      )}
      {(obj.e || obj.a) && (
        <table className="mx-1 mb-1 text-xs">
          <tbody>
            {(obj.e ?? []).map(([k, v], i) => (
              <tr key={`e${i}`}>
                <td className={`border ${cell} text-right`}>
                  <ValueView v={k} heap={heapless} onHover={onHover} />
                </td>
                <td className={`border ${cell}`}>
                  <ValueView v={v} heap={heapless} onHover={onHover} />
                </td>
              </tr>
            ))}
            {(obj.a ?? []).map(([k, v]) => (
              <tr key={`a${k}`}>
                <td className={`border ${cell} text-right text-ink-300`}>{k}</td>
                <td className={`border ${cell}`}>
                  <ValueView v={v} heap={heapless} onHover={onHover} />
                </td>
              </tr>
            ))}
            {(obj.e?.length ?? 0) + (obj.a?.length ?? 0) === 0 && (
              <tr>
                <td className="px-1 text-[11px] text-ink-500">{tr("empty")}</td>
              </tr>
            )}
          </tbody>
        </table>
      )}
      {obj.more && !obj.i ? <div className="px-2 pb-1 text-[10px] text-ink-500">+{obj.more}{' '}{tr("more")}</div> : null}
    </div>
  );
}

// ── What the program printed, up to this step ──

function Output({ trace, step, last }: { trace: Trace; step: Step; last: boolean }) {
  const tr = useT();
  const text = trace.output.slice(0, step.o);
  const ref = useRef<HTMLPreElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [text]);
  return (
    <section className="flex max-h-32 min-h-[3.5rem] flex-col rounded-lg border border-ink-800 bg-ink-950" aria-label={tr("Printed output")}>
      <div className="flex items-center gap-2 border-b border-ink-800 px-2 py-0.5 text-[10px] uppercase tracking-wider text-ink-500">{tr("Printed so far")}{last && trace.status === 'limit' && (
          <span className="normal-case tracking-normal text-amber-300">{tr("Stopped after")}{' '}{trace.steps.length.toLocaleString()}{' '}{tr("steps, the most a trace keeps.")}</span>
        )}
      </div>
      <pre ref={ref} className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap px-2 py-1 font-mono text-[12px] text-ink-100">
        {text || <span className="text-ink-500">Nothing printed yet.</span>}
        {last && trace.error && <span className="block text-red-300">{tr(trace.error)}</span>}
      </pre>
    </section>
  );
}

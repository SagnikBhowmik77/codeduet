'use client';

import Editor, { type OnMount } from '@monaco-editor/react';
import { Bookmark, Check, Code2, Link2, Pause, PenLine, Play, RotateCcw, SkipBack, SkipForward } from 'lucide-react';
import dynamic from 'next/dynamic';
import type * as Monaco from 'monaco-editor';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { replayApi, type ApiError, type Session } from '@/lib/api';
import type { ChatState } from '@/lib/chat';
import { formatClock, languageLabel } from '@/lib/format';
import { defineTheme, useMonacoTheme } from '@/lib/monaco';
import { buildTimeline, countAt, eventTimes, type Timeline } from '@/lib/replay';
import { monacoLanguageOf } from '@/lib/workspace';
import { Chat } from './Chat';
import { useT } from '@/lib/i18n';
import { Button, cn } from './ui/Button';
import { Skeleton } from './ui/Data';
import { Checkbox } from './ui/Field';
import { EmptyState, ErrorState } from './ui/States';
import { boardApi, loadWhiteboard, type BoardElement } from '@/lib/whiteboard';

// Step 9N: the whiteboard as it was left at the end (the board is not recorded over time).
const BoardView = dynamic(() => loadWhiteboard().then((m) => m.BoardView), { ssr: false });

const SPEEDS = [1, 4, 16, 60] as const;
type Speed = (typeof SPEEDS)[number];
const BUCKETS = 240; // columns in the activity strip
const QUIET_MS = 2500; // with "skip quiet parts" on, never wait longer than this for the next event
const ERRORS: Record<string, string> = {
  session_not_found: 'You are not part of this session.',
  not_ended: 'The replay is ready once the session has ended.',
};

type Load = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; timeline: Timeline };

const noop = async () => {};
const noopSend = async () => null;

// Watch a finished session again: the shared code as it changed, with the chat beside it.
// startAt: where to open (ms from the start), e.g. from a bookmark link (?view=replay&t=…).
export function Replay({ session: s, meId, startAt = 0 }: { session: Session; meId: string | null; startAt?: number }) {
  const tr = useT();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    replayApi
      .get(s.id)
      .then((r) => {
        if (alive) setLoad({ kind: 'ready', timeline: buildTimeline(r, s.language) });
      })
      .catch((e: ApiError) => {
        if (alive) setLoad({ kind: 'error', message: ERRORS[e.code] ?? e.message ?? 'Could not load the replay.' });
      });
    return () => {
      alive = false;
    };
  }, [s.id, s.language, attempt]);

  if (load.kind === 'loading') return (
      <div role="status" aria-label={tr("Loading the replay…")} className="grid flex-1 gap-3 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Skeleton className="min-h-[50vh] rounded-2xl" />
        <Skeleton className="hidden rounded-2xl lg:block" />
      </div>
    );
  if (load.kind === 'error')
    return (
      <ErrorState
        title={tr(load.message)}
        onRetry={() => {
          setLoad({ kind: 'loading' });
          setAttempt((n) => n + 1);
        }}
      />
    );
  const tl = load.timeline;
  if (!tl.frames.length && !tl.messages.length)
    return <EmptyState kind="code" title={tr("Nothing to replay")} body={tr("Nothing was recorded for this session: no code was saved and no messages were sent.")} />;
  return <Player session={s} meId={meId} tl={tl} startAt={startAt} />;
}

function Player({ session: s, meId, tl, startAt }: { session: Session; meId: string | null; tl: Timeline; startAt: number }) {
  const tr = useT();
  const [t, setT] = useState(() => Math.min(Math.max(0, startAt), tl.duration));
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<Speed>(16);
  const [skipQuiet, setSkipQuiet] = useState(true);
  const events = useMemo(() => eventTimes(tl), [tl]);
  const [board, setBoard] = useState<BoardElement[]>([]);
  const [showBoard, setShowBoard] = useState(false);
  // The board in step with the playhead (phase 5): a shape shows once it was last changed. The server keeps
  // only the final board, so a shape moved later appears where it ended up, from the time of that move.
  const boardSecond = Math.floor(t / 1000);
  // At the end of the recording, the whole board (drawing can go on after the last code change or message).
  const atEnd = t >= tl.duration;
  const boardNow = useMemo(() => (atEnd ? board : board.filter((e) => typeof e.updated !== 'number' || e.updated <= tl.start + (boardSecond + 1) * 1000)), [board, boardSecond, tl.start, atEnd]);
  useEffect(() => {
    boardApi.get(s.id).then(setBoard).catch(() => setBoard([]));
  }, [s.id]);

  // Playback: move the clock on every animation frame. The loop reads the latest values from a ref.
  const latest = useRef({ t, speed, skipQuiet });
  useEffect(() => {
    latest.current = { t, speed, skipQuiet };
  });
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const { t: cur, speed: sp, skipQuiet: skip } = latest.current;
      let next = cur + (now - last) * sp;
      last = now;
      if (skip) {
        // Jump over long quiet stretches, landing a moment before the next thing happens.
        const upcoming = events[countAt(events, cur)];
        if (upcoming !== undefined && (upcoming - cur) / sp > QUIET_MS) next = Math.max(next, upcoming - 500 * sp);
      }
      if (next >= tl.duration) {
        latest.current.t = tl.duration;
        setT(tl.duration);
        setPlaying(false);
        return;
      }
      latest.current.t = next;
      setT(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, events, tl.duration]);

  const frameIndex = countAt(tl.frameTimes, t) - 1;
  const frame = frameIndex >= 0 ? tl.frames[frameIndex] : null;
  const shown = countAt(tl.messageTimes, t);
  // Several files (step 9D): show the one picked, else the one that changed last, else the entry file.
  const [picked, setPicked] = useState<string | null>(null);
  const lastChanged = useMemo(() => {
    for (let i = frameIndex; i >= 0 && i > frameIndex - 500; i--) if (tl.frames[i].changedFile) return tl.frames[i].changedFile;
    return null;
  }, [tl.frames, frameIndex]);
  const names = frame?.files.map((x) => x.name) ?? [];
  const fileName =
    (picked && names.includes(picked) ? picked : null) ??
    (lastChanged && names.includes(lastChanged) ? lastChanged : null) ??
    frame?.files.find((x) => x.id === frame.entry)?.name ??
    names[0] ??
    null;
  const shownFile = frame?.files.find((x) => x.name === fileName) ?? null;

  const seek = useCallback((to: number) => setT(Math.min(tl.duration, Math.max(0, to))), [tl.duration]);
  const play = () => {
    if (!playing && t >= tl.duration) seek(0);
    if (!playing) setPicked(null); // playing follows the changes from file to file
    setPlaying((p) => !p);
  };
  const prevEvent = () => {
    const i = countAt(events, t - 1) - 1;
    seek(i >= 0 ? events[i] : 0);
  };
  const nextEvent = () => seek(events[countAt(events, t)] ?? tl.duration);

  // A read-only chat cut off at the playhead.
  const messages = useMemo(() => tl.messages.slice(0, shown), [tl.messages, shown]);
  const chat: ChatState = useMemo(
    () => ({ messages, loading: false, error: null, hasMore: false, loadingOlder: false, typing: [], send: noopSend, upload: noopSend, loadOlder: noop, noteTyping: () => {} }),
    [messages],
  );

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_360px] lg:grid-rows-[minmax(0,1fr)]">
      <section className="flex min-h-[60vh] min-w-0 flex-col gap-3 rounded-2xl border border-line bg-ink-900/70 p-3 lg:min-h-0" aria-label={tr("Replay")}>
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-ink-300">
          <span>
            {frame
              ? tr("{0} · change {1} of {2}", languageLabel[frame.language], frameIndex + 1, tl.frames.length)
              : tl.frames.length
                ? tr("No code yet at this point")
                : tr("No code was saved in this session")}
          </span>
          <span className="flex items-center gap-3">
            {board.length > 0 && (
              <button
                onClick={() => setShowBoard((v) => !v)}
                aria-pressed={showBoard}
                className={cn('inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 transition-colors duration-fast', showBoard ? 'border-accent/60 bg-accent/10 text-ink-100' : 'border-line-strong text-ink-100 hover:border-ink-500')}
              >
                {showBoard ? <Code2 className="size-3.5" aria-hidden="true" /> : <PenLine className="size-3.5" aria-hidden="true" />}
                {showBoard ? tr('The code') : tr('Whiteboard')}
              </button>
            )}
            <span className="tabular-nums">
              {tr('{0} of {1} messages', shown, tl.messages.length)}
            </span>
          </span>
        </div>
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-line">
          {frame && frame.files.length > 1 && (
            <div className="flex items-stretch gap-px overflow-x-auto border-b border-line bg-ink-950 text-xs" role="tablist" aria-label={tr("Files at this moment")}>
              {frame.files.map((x) => (
                <button
                  key={x.id}
                  role="tab"
                  aria-selected={x.name === fileName}
                  onClick={() => setPicked(x.name)}
                  title={x.name}
                  className={`flex shrink-0 items-center gap-1 px-3 py-1.5 ${x.name === fileName ? 'border-b-2 border-accent bg-ink-900 text-ink-100' : 'text-ink-500 hover:text-ink-300'}`}
                >
                  {x.id === frame.entry && <span className="text-[9px] text-student">▶</span>}
                  {x.name}
                  {x.name === frame.changedFile && <span className="h-1.5 w-1.5 rounded-full bg-amber-300" title={tr("Changed at this moment")} />}
                </button>
              ))}
            </div>
          )}
          <div className="relative min-h-0 flex-1">
            {showBoard && (
              <section aria-label={tr('Whiteboard')} className="absolute inset-0 z-10 bg-ink-950">
                <BoardView elements={boardNow} />
                <p className="pointer-events-none absolute right-3 top-3 z-10 rounded-full border border-line bg-ink-900/90 px-3 py-1 text-xs text-ink-300">
                  {boardNow.length ? tr('{0} of {1} shapes at this moment', boardNow.length, board.length) : tr('Nothing was on the board yet at this moment.')}
                </p>
              </section>
            )}
            <div className="absolute inset-0">
            <ReplayEditor
              sessionId={s.id}
              content={shownFile?.content ?? ''}
              language={fileName && frame && frame.files.length > 1 ? monacoLanguageOf(fileName) : (frame?.language ?? s.language)}
              changed={frame && frame.changedFile === fileName ? frame.changed : null}
              follow={playing}
            />
            </div>
          </div>
        </div>
        {tl.marks.length > 0 && (
          <Marks
            session={s}
            tl={tl}
            t={t}
            onSeek={(to) => {
              setPlaying(false);
              seek(to);
            }}
          />
        )}
        <Controls
          tl={tl}
          t={t}
          playing={playing}
          speed={speed}
          skipQuiet={skipQuiet}
          onPlay={play}
          onSeek={seek}
          onPrev={prevEvent}
          onNext={nextEvent}
          onSpeed={setSpeed}
          onSkipQuiet={setSkipQuiet}
        />
      </section>
      <section className="flex h-[28rem] min-h-0 flex-col gap-2 rounded-2xl border border-line bg-ink-900/70 p-3 lg:h-auto" aria-label={tr("Chat at this point")}>
        <h2 className="px-1 text-xs font-semibold uppercase tracking-[0.12em] text-ink-500">
          {tr("Chat at")} <span className="tabular-nums text-ink-300">{formatClock(t)}</span>
        </h2>
        <Chat session={s} meId={meId} chat={chat} live={false} emptyText={tr("No messages yet at this point.")} />
      </section>
    </div>
  );
}

function ReplayEditor({
  sessionId,
  content,
  language,
  changed,
  follow,
}: {
  sessionId: string;
  content: string;
  language: string;
  changed: { from: number; to: number } | null;
  follow: boolean;
}) {
  const tr = useT();
  const monacoTheme = useMonacoTheme();
  const [editor, setEditor] = useState<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const decorations = useRef<Monaco.editor.IEditorDecorationsCollection | null>(null);
  const onMount: OnMount = (ed) => {
    decorations.current = ed.createDecorationsCollection();
    setEditor(ed);
  };

  // Mark the lines this change touched; while playing, keep them in view.
  useEffect(() => {
    const d = decorations.current;
    if (!editor || !d) return;
    if (!changed) {
      d.clear();
      return;
    }
    d.set([
      {
        range: { startLineNumber: changed.from, startColumn: 1, endLineNumber: changed.to, endColumn: 1 },
        options: { isWholeLine: true, className: 'replay-changed-line', linesDecorationsClassName: 'replay-changed-gutter' },
      },
    ]);
    if (follow) editor.revealLinesInCenterIfOutsideViewport(changed.from, changed.to);
  }, [editor, changed, content, follow]);

  return (
    <Editor
      height="100%"
      theme={monacoTheme}
      language={language}
      path={`replay-${sessionId}`}
      value={content}
      beforeMount={defineTheme}
      onMount={onMount}
      loading={<p className="p-4 text-sm text-ink-500">{tr("Loading the editor…")}</p>}
      options={{
        readOnly: true,
        readOnlyMessage: { value: tr('This is a replay; the code is read-only.') },
        fontSize: 14,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        automaticLayout: true,
        padding: { top: 12 },
        renderLineHighlight: 'none',
      }}
    />
  );
}

// Bookmarks made during the session: click one to jump there. "Link" copies a link that opens the
// replay at that moment.
function Marks({ session: s, tl, t, onSeek }: { session: Session; tl: Timeline; t: number; onSeek: (t: number) => void }) {
  const tr = useT();
  const [copied, setCopied] = useState<string | null>(null);
  const author = (id: string | null) => (id === s.mentor.id ? s.mentor.fullName : id === s.student?.id ? s.student.fullName : 'Someone');
  async function copyLink(id: string, at: number) {
    const url = `${location.origin}${location.pathname}?view=replay&t=${Math.round(at)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(id);
      setTimeout(() => setCopied((c) => (c === id ? null : c)), 2000);
    } catch {
      // The clipboard was refused; nothing else to do.
    }
  }
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label={tr("Bookmarks")}>
      {tl.marks.map((m) => {
        const here = Math.abs(t - m.t) < 1000;
        return (
          <li key={m.id} className={cn('flex h-8 max-w-full items-center rounded-full border text-xs text-ink-100 transition-colors duration-fast', here ? 'border-amber-300/70 bg-amber-300/10' : 'border-line-strong')}>
            <button onClick={() => onSeek(m.t)} className="flex h-full min-w-0 items-center gap-1.5 pl-3 pr-2" title={tr("Bookmarked by {0}", author(m.createdById))}>
              <Bookmark className="size-3 shrink-0 text-amber-300" aria-hidden="true" />
              <span className="tabular-nums">{formatClock(m.t)}</span>
              {m.note && <span className="truncate">{m.note}</span>}
            </button>
            <button
              onClick={() => void copyLink(m.id, m.t)}
              className="grid h-full w-8 shrink-0 place-items-center border-l border-line-strong text-ink-500 transition-colors duration-fast hover:text-ink-100"
              aria-label={copied === m.id ? tr("Copied") : tr("Copy a link to this moment")}
              title={tr("Copy a link to this moment")}
            >
              {copied === m.id ? <Check className="size-3.5 text-success" aria-hidden="true" /> : <Link2 className="size-3.5" aria-hidden="true" />}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Controls({
  tl,
  t,
  playing,
  speed,
  skipQuiet,
  onPlay,
  onSeek,
  onPrev,
  onNext,
  onSpeed,
  onSkipQuiet,
}: {
  tl: Timeline;
  t: number;
  playing: boolean;
  speed: Speed;
  skipQuiet: boolean;
  onPlay: () => void;
  onSeek: (t: number) => void;
  onPrev: () => void;
  onNext: () => void;
  onSpeed: (s: Speed) => void;
  onSkipQuiet: (on: boolean) => void;
}) {
  const tr = useT();
  const strip = useRef<HTMLDivElement>(null);
  // How busy each slice of the session was: code changes as bars, messages as dots.
  const activity = useMemo(() => {
    const edits = new Array<number>(BUCKETS).fill(0);
    const col = (time: number) => Math.min(BUCKETS - 1, Math.floor((time / tl.duration) * BUCKETS));
    tl.frameTimes.forEach((time) => edits[col(time)]++);
    const peak = Math.max(1, ...edits);
    const dots = tl.messages.map((m, i) => ({ id: m.id, x: tl.messageTimes[i] / tl.duration, system: m.kind === 'system' }));
    return { edits: edits.map((n) => n / peak), dots };
  }, [tl]);

  const seekFromStrip = (clientX: number) => {
    const box = strip.current?.getBoundingClientRect();
    if (!box) return;
    onSeek(((clientX - box.left) / box.width) * tl.duration);
  };

  return (
    <div className="flex flex-col gap-2">
      <div
        ref={strip}
        className="relative h-10 cursor-pointer overflow-hidden rounded-xl border border-line bg-ink-950"
        onPointerDown={(e) => seekFromStrip(e.clientX)}
        aria-hidden="true"
        title={tr("Bars: code changes · dots: chat messages · yellow: bookmarks")}
      >
        <svg className="absolute inset-0 h-full w-full" viewBox={`0 0 ${BUCKETS} 100`} preserveAspectRatio="none">
          {activity.edits.map((v, i) => (v ? <rect key={i} x={i} y={100 - v * 70} width={0.8} height={v * 70} fill="rgb(var(--mentor))" opacity={0.55} /> : null))}
        </svg>
        {activity.dots.map((d) => (
          <span
            key={d.id}
            className={`absolute top-1 h-1.5 w-1.5 -translate-x-1/2 rounded-full ${d.system ? 'bg-ink-500' : 'bg-student'}`}
            style={{ left: `${d.x * 100}%` }}
          />
        ))}
        {tl.marks.map((m) => (
          <span key={m.id} className="absolute bottom-0 h-3 w-1 -translate-x-1/2 rounded-sm bg-amber-300" style={{ left: `${(m.t / tl.duration) * 100}%` }} />
        ))}
        <span className="absolute inset-y-0 w-0.5 bg-ink-100 shadow-glow-sm" style={{ left: `${(t / tl.duration) * 100}%` }} />
      </div>
      <input
        type="range"
        min={0}
        max={tl.duration}
        step={100}
        value={t}
        onChange={(e) => onSeek(Number(e.target.value))}
        aria-label={tr("Replay position")}
        aria-valuetext={tr('{0} of {1}', formatClock(t), formatClock(tl.duration))}
        className="w-full accent-[rgb(var(--mentor))]"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="icon-sm" onClick={onPrev} aria-label={tr("Previous change or message")} title={tr("Previous change or message")}>
          <SkipBack aria-hidden="true" />
        </Button>
        <Button size="sm" onClick={onPlay} className="min-w-24">
          {playing ? <Pause aria-hidden="true" /> : t >= tl.duration ? <RotateCcw aria-hidden="true" /> : <Play aria-hidden="true" />}
          {playing ? tr("Pause") : t >= tl.duration ? tr("Play again") : tr("Play")}
        </Button>
        <Button variant="secondary" size="icon-sm" onClick={onNext} aria-label={tr("Next change or message")} title={tr("Next change or message")}>
          <SkipForward aria-hidden="true" />
        </Button>
        <span className="min-w-[7rem] px-1 text-xs tabular-nums text-ink-300">
          {formatClock(t)} / {formatClock(tl.duration)}
        </span>
        <div className="inline-flex gap-0.5 rounded-xl border border-line bg-ink-950/60 p-0.5" role="group" aria-label={tr("Playback speed")}>
          {SPEEDS.map((sp) => (
            <button
              key={sp}
              onClick={() => onSpeed(sp)}
              aria-pressed={speed === sp}
              className={cn('h-7 min-w-8 rounded-lg px-2 text-xs tabular-nums transition-colors duration-fast', speed === sp ? 'bg-ink-800 font-medium text-ink-100' : 'text-ink-300 hover:text-ink-100')}
            >
              {sp}×
            </button>
          ))}
        </div>
        <Checkbox className="sm:ml-auto" checked={skipQuiet} onCheckedChange={(v) => onSkipQuiet(v === true)} label={tr("Skip quiet parts")} />
      </div>
    </div>
  );
}

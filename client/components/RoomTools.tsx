'use client';

import { useEffect, useRef, useState } from 'react';
import { REACTIONS, type AgendaItem, type Control, type Session } from '@/lib/api';
import { beep, SHORTCUTS, type Classroom, type FloatingReaction, type ListApi, useAgenda, useBookmarks, useGoals } from '@/lib/classroom';
import { formatClock } from '@/lib/format';
import { useT } from '@/lib/i18n';

// The live room toolkit (step 9A): toolbar, shared agenda, floating reactions, shortcut list.

const CONTROL_LABEL: Record<Control, string> = { both: 'Both type', mentor: 'Watch me', student: 'Your turn' };
const TIMER_PRESETS = [5, 10, 15, 25, 45];
const POMODORO_MS = 25 * 60_000;

type Bookmarks = ReturnType<typeof useBookmarks>;

export function nameIn(s: Session, userId: string) {
  if (userId === s.mentor.id) return s.mentor.fullName;
  if (userId === s.student?.id) return s.student.fullName;
  return 'Someone';
}

// Sends a call shortcut (mic, camera, picture-in-picture) to the video panel.
export function callAction(action: 'mic' | 'cam' | 'pip') {
  window.dispatchEvent(new CustomEvent('codeduet:call', { detail: action }));
}

// Same event as Room.jumpTo (not imported, to keep RoomTools free of a cycle with Room).
function jump(target: 'code' | 'chat' | 'call' | 'board') {
  window.dispatchEvent(new CustomEvent('codeduet:jump', { detail: target }));
}

function isTyping(e: KeyboardEvent) {
  const el = e.target as HTMLElement | null;
  return Boolean(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable || el.closest('.monaco-editor')));
}

export function RoomToolbar({
  session: s,
  meId,
  room,
  bookmarks,
  focus,
  onFocus,
  laser,
  onLaser,
}: {
  session: Session;
  meId: string;
  room: Classroom;
  bookmarks: Bookmarks;
  focus: boolean;
  onFocus: (on: boolean) => void;
  laser: boolean;
  onLaser: (on: boolean) => void;
}) {
  const tr = useT();
  const isMentor = s.myRole === 'mentor';
  const { state } = room;
  const mine = state.signals[meId]?.kind ?? null;
  const [note, setNote] = useState<string | null>(null); // a toast line
  const [error, setError] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  const [marking, setMarking] = useState(false);

  const flash = (text: string) => {
    setNote(text);
    setTimeout(() => setNote((n) => (n === text ? null : n)), 2500);
  };
  const run = async (p: Promise<string | null>) => {
    const err = await p;
    setError(err);
    if (err) setTimeout(() => setError((e) => (e === err ? null : e)), 4000);
    return err;
  };
  const toggleSignal = (kind: 'hand' | 'stuck') => run(room.signal(mine === kind ? null : kind));
  const quickBookmark = async () => {
    const err = await run(bookmarks.add(''));
    if (!err && s.startedAt) flash(`Bookmarked ${formatClock(Date.now() - Date.parse(s.startedAt))}`);
  };

  // Keyboard shortcuts (Alt + letter; "?" for the list).
  const keys = useRef({ toggleSignal, quickBookmark, focus, laser, isMentor });
  useEffect(() => {
    keys.current = { toggleSignal, quickBookmark, focus, laser, isMentor };
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = keys.current;
      if (e.key === '?' && !isTyping(e)) {
        e.preventDefault();
        setHelp((h) => !h);
        return;
      }
      if (e.key === 'Escape') setHelp(false);
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const map: Record<string, () => void> = {
        KeyM: () => callAction('mic'),
        KeyV: () => callAction('cam'),
        KeyH: () => void k.toggleSignal('hand'),
        KeyB: () => void k.quickBookmark(),
        KeyF: () => onFocus(!k.focus),
        KeyL: () => k.isMentor && onLaser(!k.laser),
        // Panel jumps; the room (Room.tsx) shows the panel and puts the keyboard in it.
        Digit1: () => jump('code'),
        Digit2: () => jump('chat'),
        Digit3: () => jump('call'),
        KeyW: () => jump('board'),
      };
      const fn = map[e.code];
      if (fn) {
        e.preventDefault();
        fn();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onFocus, onLaser]);

  return (
    <div className="relative flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-ink-900/70 px-3 py-2" role="toolbar" aria-label={tr("Room tools")}>
      {isMentor ? (
        <div className="flex rounded-lg border border-ink-800 bg-ink-950 p-0.5" role="group" aria-label={tr("Who can type")}>
          {(['both', 'mentor', 'student'] as Control[]).map((c) => (
            <button
              key={c}
              aria-pressed={state.control === c}
              onClick={() => void run(room.setControl(c))}
              title={c === 'mentor' ? tr("Only you can type; the student watches") : c === 'student' ? tr("Only the student can type") : tr("Both of you can type")}
              className={`rounded-md px-2.5 py-1 text-xs transition ${state.control === c ? 'bg-ink-700 text-ink-100' : 'text-ink-500 hover:text-ink-100'}`}
            >
              {tr(CONTROL_LABEL[c])}
            </button>
          ))}
        </div>
      ) : (
        <span
          className={`rounded-lg px-2.5 py-1 text-xs ${state.control === 'mentor' ? 'bg-amber-400/15 text-amber-300' : state.control === 'student' ? 'bg-student-soft text-student' : 'bg-ink-950 text-ink-300'}`}
        >
          {state.control === 'mentor' ? tr("Watch mode: {0} is typing", s.mentor.fullName) : state.control === 'student' ? tr("Your turn to type") : tr("You can both type")}
        </span>
      )}

      {!isMentor && (
        <>
          <ToolButton pressed={mine === 'hand'} onClick={() => void toggleSignal('hand')} title={tr("Raise your hand (Alt + H)")}>
            ✋ {mine === 'hand' ? tr("Hand up") : tr("Raise hand")}
          </ToolButton>
          <ToolButton pressed={mine === 'stuck'} onClick={() => void toggleSignal('stuck')} title={tr("Quietly tell your mentor you are stuck")} tone="amber">
            {mine === 'stuck' ? tr("Marked as stuck") : tr("I'm stuck")}
          </ToolButton>
        </>
      )}
      {isMentor && <SignalAlerts session={s} room={room} />}

      <div className="flex items-center" role="group" aria-label={tr("Reactions")}>
        {REACTIONS.map((emoji) => (
          <button key={emoji} onClick={() => void run(room.react(emoji))} className="rounded-md px-1.5 py-1 text-base leading-none transition hover:bg-ink-800" aria-label={tr("React {0}", emoji)}>
            {emoji}
          </button>
        ))}
      </div>

      <RoomTimer session={s} room={room} isMentor={isMentor} run={run} />
      {isMentor && (
        <ToolButton pressed={state.pomodoro} onClick={() => void run(room.setPomodoro(!state.pomodoro))} title={tr("A reminder to take a 5-minute break every 25 minutes, for both of you")}>{tr("☕ Breaks")}{' '}{state.pomodoro ? 'on' : 'off'}
        </ToolButton>
      )}
      <PomodoroReminder session={s} on={state.pomodoro} />
      {isMentor ? (
        <ToolButton
          pressed={Boolean(state.hints)}
          onClick={() => void run(room.setHints(!state.hints))}
          title={tr("Let the student ask the AI for hints (the AI panel beside the code). Hints never give the finished code.")}
        >{tr("💡 AI hints")}{' '}{state.hints ? 'on' : 'off'}
        </ToolButton>
      ) : (
        state.hints && (
          <span className="rounded-lg bg-student-soft px-2.5 py-1 text-xs text-student" title={tr("Ask for a hint in the AI panel beside the code")}>{tr("💡 Hints on")}</span>
        )
      )}

      <div className="relative">
        <ToolButton onClick={() => setMarking((m) => !m)} title={tr("Mark this moment; it links to that point in the replay (Alt + B)")}>{tr("🔖 Bookmark")}</ToolButton>
        {marking && (
          <BookmarkForm
            onCancel={() => setMarking(false)}
            onSave={async (text) => {
              const err = await run(bookmarks.add(text));
              if (!err) {
                setMarking(false);
                flash('Bookmarked');
              }
            }}
          />
        )}
      </div>

      <div className="ml-auto flex items-center gap-1.5">
        {isMentor && (
          <ToolButton pressed={laser} onClick={() => onLaser(!laser)} title={tr("Laser pointer: point at code on the student's screen without moving their cursor (Alt + L, or hold Alt)")}>{tr("🔴 Laser")}</ToolButton>
        )}
        <ToolButton onClick={() => callAction('pip')} title={tr("Float the other person's video over everything (picture-in-picture)")}>{tr("Pop out video")}</ToolButton>
        <ToolButton pressed={focus} onClick={() => onFocus(!focus)} title={tr("Hide the video and chat so the editor fills the room (Alt + F)")}>
          {focus ? tr("Exit focus") : tr("Focus")}
        </ToolButton>
        <button onClick={() => setHelp((h) => !h)} className="grid size-8 place-items-center rounded-lg border border-line-strong text-xs text-ink-300 hover:border-ink-500/60 hover:text-ink-100" aria-label={tr("Keyboard shortcuts")} title={tr("Keyboard shortcuts (?)")}>
          ?
        </button>
      </div>

      {(note || error) && (
        <p role="status" className={`basis-full text-[11px] ${error ? 'text-red-300' : 'text-student'}`}>
          {tr(error ?? note)}
        </p>
      )}
      {help && <ShortcutHelp onClose={() => setHelp(false)} />}
    </div>
  );
}

function ToolButton({
  pressed,
  onClick,
  title,
  tone,
  children,
}: {
  pressed?: boolean;
  onClick: () => void;
  title: string;
  tone?: 'amber';
  children: React.ReactNode;
}) {
  const on = tone === 'amber' ? 'border-amber-400/60 bg-amber-400/15 text-amber-200' : 'border-mentor/60 bg-mentor-soft text-mentor';
  return (
    <button
      onClick={onClick}
      title={title}
      aria-pressed={pressed === undefined ? undefined : pressed}
      className={`h-8 rounded-lg border px-2.5 text-xs transition-colors duration-fast ${pressed ? on : 'border-line-strong text-ink-100 hover:border-ink-500/60 hover:bg-ink-800/60'}`}
    >
      {children}
    </button>
  );
}

// Mentor: the student's raised hand or "I'm stuck", with a beep when it first appears.
function SignalAlerts({ session: s, room }: { session: Session; room: Classroom }) {
  const tr = useT();
  const signals = Object.entries(room.state.signals).filter(([id]) => id !== s.mentor.id);
  const seen = useRef(new Set<string>());
  useEffect(() => {
    const now = new Set(signals.map(([id, x]) => `${id}:${x.kind}:${x.at}`));
    if ([...now].some((k) => !seen.current.has(k))) beep();
    seen.current = now;
  });
  if (!signals.length) return null;
  return (
    <>
      {signals.map(([id, x]) => (
        <span key={id} role="alert" className={`flex items-center gap-2 rounded-lg px-2.5 py-1 text-xs ${x.kind === 'stuck' ? 'bg-amber-400/15 text-amber-200' : 'bg-student-soft text-student'}`}>
          {x.kind === 'stuck' ? tr("{0} is stuck", nameIn(s, id)) : tr("✋ {0} raised a hand", nameIn(s, id))}
          <button onClick={() => void room.signal(null, id)} className="rounded px-1.5 text-[11px] underline-offset-2 hover:underline">{tr("Lower")}</button>
        </span>
      ))}
    </>
  );
}

// The shared countdown. The mentor starts and stops it; both see it, and both hear a beep at zero.
function RoomTimer({ session: s, room, isMentor, run }: { session: Session; room: Classroom; isMentor: boolean; run: (p: Promise<string | null>) => Promise<string | null> }) {
  const tr = useT();
  const timer = room.state.timer;
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState(false);
  const [minutes, setMinutes] = useState(15);
  const [label, setLabel] = useState('');
  const rang = useRef<string | null>(null);

  useEffect(() => {
    if (!timer) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [timer]);

  const left = timer ? Date.parse(timer.endsAt) - now : 0;
  useEffect(() => {
    if (timer && left <= 0 && rang.current !== timer.endsAt) {
      rang.current = timer.endsAt;
      beep();
    }
  }, [timer, left]);

  return (
    <div className="relative flex items-center gap-1.5">
      {timer ? (
        <span
          className={`rounded-lg px-2.5 py-1 font-mono text-xs tabular-nums ${left <= 0 ? 'animate-pulse bg-red-400/20 text-red-200' : left < 60_000 ? 'bg-amber-400/15 text-amber-200' : 'bg-ink-950 text-ink-100'}`}
          title={tr("Timer started by {0}", nameIn(s, timer.by))}
          role="timer"
        >
          ⏱ {timer.label ? `${timer.label} · ` : ''}
          {left <= 0 ? tr("Time's up") : formatClock(left)}
        </span>
      ) : null}
      {isMentor &&
        (timer ? (
          <ToolButton onClick={() => void run(room.stopTimer())} title={tr("Stop the timer for both of you")}>
            {left <= 0 ? tr("Clear") : tr("Stop")}
          </ToolButton>
        ) : (
          <ToolButton pressed={open} onClick={() => setOpen((o) => !o)} title={tr("Start a countdown both of you can see")}>{tr("⏱ Timer")}</ToolButton>
        ))}
      {open && !timer && (
        <form
          className="absolute left-0 top-9 z-30 flex w-64 flex-col gap-2 rounded-lg border border-ink-700 bg-ink-900 p-3 shadow-xl"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!(await run(room.startTimer(minutes, label.trim())))) {
              setOpen(false);
              setLabel('');
            }
          }}
        >
          <label className="flex flex-col gap-1 text-[11px] text-ink-300">{tr("What for (optional)")}<input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} placeholder={tr("e.g. Solve two sum")} className="rounded-md border border-ink-700 bg-ink-950 px-2 py-1 text-xs text-ink-100" />
          </label>
          <div className="flex flex-wrap gap-1">
            {TIMER_PRESETS.map((m) => (
              <button type="button" key={m} onClick={() => setMinutes(m)} aria-pressed={minutes === m} className={`rounded-md px-2 py-1 text-xs ${minutes === m ? 'bg-ink-700 text-ink-100' : 'text-ink-500 hover:text-ink-100'}`}>
                {m}{' '}{tr("min")}</button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-[11px] text-ink-300">{tr("Minutes")}<input type="number" min={1} max={180} value={minutes} onChange={(e) => setMinutes(Math.max(1, Math.min(180, Number(e.target.value) || 1)))} className="w-16 rounded-md border border-ink-700 bg-ink-950 px-2 py-1 text-xs text-ink-100" />
          </label>
          <button className="rounded-md bg-mentor px-3 py-1.5 text-xs font-medium text-ink-950">{tr("Start for both")}</button>
        </form>
      )}
    </div>
  );
}

// Every 25 minutes of the session (while break reminders are on): a gentle nudge on both screens.
function PomodoroReminder({ session: s, on }: { session: Session; on: boolean }) {
  const tr = useT();
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!on || !s.startedAt) return;
    const elapsed = Date.now() - Date.parse(s.startedAt);
    const wait = POMODORO_MS - (elapsed % POMODORO_MS);
    let repeat: ReturnType<typeof setInterval> | undefined;
    const first = setTimeout(() => {
      setShow(true);
      beep();
      repeat = setInterval(() => {
        setShow(true);
        beep();
      }, POMODORO_MS);
    }, wait);
    return () => {
      clearTimeout(first);
      if (repeat) clearInterval(repeat);
    };
  }, [on, s.startedAt]);
  if (!show || !on) return null;
  return (
    <div role="alert" className="fixed bottom-4 right-4 z-40 flex max-w-xs flex-col gap-2 rounded-xl border border-student/40 bg-ink-900 p-4 shadow-2xl">
      <p className="text-sm font-medium">{tr("☕ Time for a 5-minute break")}</p>
      <p className="text-xs text-ink-300">{tr("You have been at it for another 25 minutes. Stretch, drink some water, rest your eyes.")}</p>
      <button onClick={() => setShow(false)} className="self-start rounded-md bg-student px-3 py-1 text-xs font-medium text-ink-950">{tr("OK")}</button>
    </div>
  );
}

function BookmarkForm({ onSave, onCancel }: { onSave: (note: string) => void; onCancel: () => void }) {
  const tr = useT();
  const [text, setText] = useState('');
  return (
    <form
      className="absolute left-0 top-9 z-30 flex w-72 flex-col gap-2 rounded-lg border border-ink-700 bg-ink-900 p-3 shadow-xl"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(text.trim());
      }}
    >
      <label className="flex flex-col gap-1 text-[11px] text-ink-300">{tr("What happened here? (optional)")}<input autoFocus value={text} onChange={(e) => setText(e.target.value)} maxLength={200} placeholder={tr("e.g. Explained the base case")} className="rounded-md border border-ink-700 bg-ink-950 px-2 py-1 text-xs text-ink-100" />
      </label>
      <div className="flex gap-2">
        <button className="rounded-md bg-mentor px-3 py-1 text-xs font-medium text-ink-950">{tr("Bookmark this moment")}</button>
        <button type="button" onClick={onCancel} className="rounded-md px-2 py-1 text-xs text-ink-300 hover:text-ink-100">{tr("Cancel")}</button>
      </div>
    </form>
  );
}

function ShortcutHelp({ onClose }: { onClose: () => void }) {
  const tr = useT();
  return (
    <div className="absolute right-0 top-11 z-40 w-[22rem] max-w-[calc(100vw-2rem)] rounded-2xl border border-line-strong bg-overlay p-4 shadow-float" role="dialog" aria-label={tr("Keyboard shortcuts")}>
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-semibold">{tr("Keyboard shortcuts")}</h3>
        <button onClick={onClose} className="grid size-7 place-items-center rounded-lg text-ink-500 hover:bg-ink-800 hover:text-ink-100" aria-label={tr("Close")}>
          ✕
        </button>
      </div>
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 text-xs">
        {SHORTCUTS.map((x) => (
          <div key={x.keys} className="contents">
            <dt>
              <kbd className="kbd whitespace-nowrap">{x.keys}</kbd>
            </dt>
            <dd className="text-ink-300">{tr(x.what)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

// Reactions rise and fade over the editor on both screens.
export function ReactionLayer({ session: s, reactions }: { session: Session; reactions: FloatingReaction[] }) {
  return (
    <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden" aria-live="polite">
      {reactions.map((r) => (
        <span key={r.id} className="reaction-float absolute bottom-6 flex flex-col items-center" style={{ left: `${r.left}%` }}>
          <span className="text-4xl drop-shadow">{r.emoji}</span>
          <span className="rounded-full bg-black/60 px-1.5 text-[10px] text-ink-100">{nameIn(s, r.userId)}</span>
        </span>
      ))}
    </div>
  );
}

// The shared agenda, pinned at the top of the room. Both people add, tick, rename and remove items.
export function AgendaBar({ session: s, readOnly, defaultOpen = true }: { session: Session; readOnly?: boolean; defaultOpen?: boolean }) {
  return <ListBar list={useAgenda(s.id)} words={AGENDA_WORDS} readOnly={readOnly} defaultOpen={defaultOpen} />;
}

// Goals (step 9B): set before the session, ticked at the end. tickOnly: after the session, goals can
// still be ticked ("did we reach it?") but not added, renamed or removed.
export function GoalsBar({ session: s, readOnly, tickOnly, defaultOpen = true }: { session: Session; readOnly?: boolean; tickOnly?: boolean; defaultOpen?: boolean }) {
  return <ListBar list={useGoals(s.id)} words={GOAL_WORDS} readOnly={readOnly} tickOnly={tickOnly} defaultOpen={defaultOpen} />;
}

type ListWords = { title: string; count: string; item: string; tick: string; first: string; more: string; max: number };
const AGENDA_WORDS: ListWords = {
  title: 'Agenda',
  count: 'done',
  item: 'agenda item',
  tick: 'Done',
  first: 'Plan the session: add what you want to cover…',
  more: 'Add another item…',
  max: 20,
};
const GOAL_WORDS: ListWords = {
  title: 'Goals',
  count: 'reached',
  item: 'goal',
  tick: 'Reached',
  first: 'What should the student be able to do by the end?',
  more: 'Add another goal…',
  max: 8,
};

function ListBar({ list: agenda, words, readOnly, tickOnly, defaultOpen = true }: { list: ListApi; words: ListWords; readOnly?: boolean; tickOnly?: boolean; defaultOpen?: boolean }) {
  const tr = useT();
  const [open, setOpen] = useState(defaultOpen);
  // tickOnly: the list cannot change shape, but its boxes can be ticked.
  const fixed = readOnly || tickOnly;
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const done = agenda.items.filter((i) => i.done).length;

  if (fixed && agenda.loaded && !agenda.items.length) return null;
  return (
    <section className="rounded-xl border border-ink-800 bg-ink-900 px-3 py-2" aria-label={words.title}>
      <div className="flex items-center gap-2">
        <button onClick={() => setOpen((o) => !o)} className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-ink-500 hover:text-ink-100" aria-expanded={open}>
          <span aria-hidden>{open ? '▾' : '▸'}</span> {words.title}
        </button>
        {agenda.items.length > 0 && (
          <span className="text-[11px] tabular-nums text-ink-500">
            {done}{' '}{tr("of")}{' '}{agenda.items.length} {words.count}
          </span>
        )}
        {tickOnly && agenda.items.length > 0 && <span className="text-[11px] text-ink-500">{tr("· tick the ones you reached")}</span>}
        {agenda.error && <span className="text-[11px] text-red-300">{tr(agenda.error)}</span>}
      </div>
      {open && (
        <div className="mt-2 flex flex-col gap-2">
          {agenda.items.length > 0 && (
            <ul className="flex flex-wrap gap-1.5">
              {agenda.items.map((item) => (
                <AgendaChip
                  key={item.id}
                  item={item}
                  words={words}
                  readOnly={readOnly}
                  fixed={fixed}
                  editing={editing === item.id}
                  onEdit={() => setEditing(item.id)}
                  onDone={() => setEditing(null)}
                  agenda={agenda}
                />
              ))}
            </ul>
          )}
          {!fixed && agenda.items.length < words.max && (
            <form
              className="flex gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                const t = text.trim();
                if (!t) return;
                // Clear at once so typing during the request starts a new item; restore on failure.
                setText('');
                if (await agenda.add(t)) setText((now) => now || t);
              }}
            >
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxLength={200}
                placeholder={agenda.items.length ? words.more : words.first}
                aria-label={tr("New {0}", words.item)}
                className="min-w-0 flex-1 rounded-md border border-ink-800 bg-ink-950 px-2 py-1 text-xs text-ink-100 placeholder:text-ink-500"
              />
              <button disabled={!text.trim()} className="rounded-md border border-ink-700 px-2.5 py-1 text-xs text-ink-100 hover:border-ink-500 disabled:opacity-50">{tr("Add")}</button>
            </form>
          )}
        </div>
      )}
    </section>
  );
}

function AgendaChip({
  item,
  words,
  readOnly,
  fixed,
  editing,
  onEdit,
  onDone,
  agenda,
}: {
  item: AgendaItem;
  words: ListWords;
  readOnly?: boolean;
  // Cannot be renamed or removed (readOnly also cannot be ticked).
  fixed?: boolean;
  editing: boolean;
  onEdit: () => void;
  onDone: () => void;
  agenda: ListApi;
}) {
  const tr = useT();
  const [text, setText] = useState(item.text);
  if (editing) {
    return (
      <li>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const t = text.trim();
            if (!t || t === item.text || !(await agenda.rename(item, t))) onDone();
          }}
          className="flex gap-1"
        >
          <input autoFocus value={text} onChange={(e) => setText(e.target.value)} onBlur={onDone} maxLength={200} aria-label={words.item} className="w-56 rounded-md border border-mentor/60 bg-ink-950 px-2 py-0.5 text-xs" />
        </form>
      </li>
    );
  }
  return (
    <li className={`group flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs ${item.done ? 'border-student/40 bg-student-soft text-student' : 'border-ink-700 text-ink-100'}`}>
      <input type="checkbox" checked={item.done} disabled={readOnly} onChange={() => void agenda.toggle(item)} className="accent-student" aria-label={`${words.tick}: ${item.text}`} />
      <span className={item.done ? 'line-through decoration-student/60' : ''} onDoubleClick={fixed ? undefined : onEdit} title={fixed ? undefined : tr("Double-click to rename")}>
        {item.text}
      </span>
      {!fixed && (
        <button onClick={() => void agenda.remove(item)} className="text-ink-500 opacity-0 transition hover:text-red-300 group-hover:opacity-100 focus:opacity-100" aria-label={tr("Remove {0}", item.text)}>
          ✕
        </button>
      )}
    </li>
  );
}

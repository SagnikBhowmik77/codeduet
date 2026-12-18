'use client';

import { Check, Code2, Copy, LogOut, Maximize2, MessageSquare, Minimize2, PenLine, Play, RefreshCw, Square, Video, WifiOff } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { interviewApi, inviteUrl, sessionsApi, type ApiError, type Session } from '@/lib/api';
import { InterviewBar, InterviewReport } from './Interview';
import type { CollabUser } from '@/lib/collab';
import { useChat, type ChatState } from '@/lib/chat';
import { Chat } from './Chat';
import { Recap } from './Recap';
import { Practice } from './Practice';
import { CaptionStrip, Transcript } from './Captions';
import { AgendaBar, GoalsBar, ReactionLayer, RoomToolbar } from './RoomTools';
import { GuestBanner, GuestTag, Lobby, passedLobby, WaitingRoomPanel } from './BeforeSession';
import { useBookmarks, useClassroom, useLaser } from '@/lib/classroom';
import { VideoCall } from './VideoCall';
import { formatClock, formatDuration, formatWhen, languageLabel } from '@/lib/format';
import { getSocket, useSessionRoom, useSocketEvent } from '@/lib/socket';
import { LogoMark } from './Logo';
import { StatusBadge } from './SessionCard';
import { RateSession } from './Bookings';
import { ReportBlock } from './Safety';
import { DisplayMenu } from './Display';
import { useAsk } from './ui/Ask';
import { Button, cn } from './ui/Button';
import { Avatar, Skeleton } from './ui/Data';
import { Input } from './ui/Field';
import { EmptyState, ErrorState } from './ui/States';
import { useT } from '@/lib/i18n';

// The session room (redesign, phase 4): quiet and still, so the code is the loudest thing on screen.
// A slim header, a connection bar with "Try now", the editor beside a resizable column with the
// call and the chat, a Code / Chat / Call / Board switcher (Alt + 1 / 2 / 3 / W), and an invite
// card while the session waits to start.

// Monaco runs in the browser only.
const CodeEditor = dynamic(() => import('./CodeEditor').then((m) => m.CodeEditor), {
  ssr: false,
  loading: () => <LoadingNote text="Loading the editor…" />,
});
const Replay = dynamic(() => import('./Replay').then((m) => m.Replay), {
  ssr: false,
  loading: () => <LoadingNote text="Loading the replay…" />,
});

function LoadingNote({ text }: { text: string }) {
  const tr = useT();
  return (
    <div className="flex flex-1 flex-col gap-2 p-4" role="status" aria-label={tr(text)}>
      <Skeleton className="h-4 w-1/3" />
      <Skeleton className="h-4 w-2/3" />
      <Skeleton className="h-4 w-1/2" />
    </div>
  );
}

type State = { kind: 'loading' } | { kind: 'ready'; session: Session } | { kind: 'error'; message: string };

// Where a jump (switcher button or Alt + 1 / 2 / 3 / W) goes. RoomTools sends the same event.
export type JumpTarget = 'code' | 'chat' | 'call' | 'board';
export function jumpTo(target: JumpTarget) {
  window.dispatchEvent(new CustomEvent<JumpTarget>('codeduet:jump', { detail: target }));
}

// Who I am in this session, for the shared editor's cursor label.
function useMe(s: Session | null): CollabUser | null {
  const id = s ? (s.myRole === 'mentor' ? s.mentor.id : s.student?.id) : undefined;
  const name = s ? (s.myRole === 'mentor' ? s.mentor.fullName : s.student?.fullName) : undefined;
  const role = s?.myRole;
  return useMemo(() => (id && name && role ? { id, name, role } : null), [id, name, role]);
}

export function Room({ id }: { id: string }) {
  const tr = useT();
  const [state, setState] = useState<State>({ kind: 'loading' });

  const load = useCallback(() => {
    sessionsApi
      .get(id)
      .then((session) => setState({ kind: 'ready', session }))
      .catch((err: ApiError) => setState({ kind: 'error', message: err.message }));
  }, [id]);

  useEffect(load, [load]);
  useSocketEvent<{ sessionId: string }>('session:changed', (m) => {
    if (m.sessionId === id) load();
  });
  const room = useSessionRoom(state.kind === 'ready' ? id : null);
  const me = useMe(state.kind === 'ready' ? state.session : null);

  if (state.kind === 'loading')
    return (
      <Shell>
        <div className="flex h-14 items-center gap-3 border-b border-line px-4">
          <LogoMark size={22} />
          <Skeleton className="h-4 w-48" />
        </div>
        <div className="grid flex-1 gap-3 p-3 lg:grid-cols-[minmax(0,1fr)_360px]" role="status" aria-label={tr('Opening the room…')}>
          <Skeleton className="min-h-[60vh] rounded-2xl" />
          <div className="hidden flex-col gap-3 lg:flex">
            <Skeleton className="aspect-video rounded-2xl" />
            <Skeleton className="flex-1 rounded-2xl" />
          </div>
        </div>
      </Shell>
    );
  if (state.kind === 'error') {
    return (
      <Shell>
        <div className="mx-auto mt-24 w-full max-w-md p-6">
          <ErrorState title={tr('Can’t open this session')} body={tr(state.message)} onRetry={load} />
          <p className="mt-4 text-center">
            <Link href="/dashboard" className="text-sm text-accent hover:underline">
              {tr('Back to dashboard')}
            </Link>
          </p>
        </div>
      </Shell>
    );
  }

  const s = state.session;
  const open = s.status !== 'ended' && s.status !== 'cancelled';
  return (
    <Shell>
      <RoomHeader session={s} online={room.online} connected={room.connected} onChanged={(session) => setState({ kind: 'ready', session })} onExpired={load} />
      {open && <ConnectionBar connected={room.connected} onReconnected={load} />}
      {s.status === 'cancelled' ? (
        <Over session={s} />
      ) : s.status === 'ended' ? (
        <Ended session={s} me={me} onSaved={load} />
      ) : (
        <Workspace session={s} me={me} connected={room.connected} onChanged={(session) => setState({ kind: 'ready', session })} onSaved={load} />
      )}
    </Shell>
  );
}

// Shown after a moment without a connection (a blip under 1.5 s shows nothing). When the
// connection is back, the session is fetched again: it may have started or ended meanwhile.
function ConnectionBar({ connected, onReconnected }: { connected: boolean; onReconnected: () => void }) {
  const tr = useT();
  const [online, setOnline] = useState(true);
  const [show, setShow] = useState(false);
  const [trying, setTrying] = useState(false);
  const wasDown = useRef(false);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  useEffect(() => {
    if (connected) {
      setShow(false);
      setTrying(false);
      if (wasDown.current) {
        wasDown.current = false;
        onReconnected();
      }
      return;
    }
    const t = setTimeout(() => {
      wasDown.current = true;
      setShow(true);
    }, 1500);
    return () => clearTimeout(t);
  }, [connected, onReconnected]);

  // "Try now" skips the socket's back-off wait and reconnects at once.
  function retry() {
    setTrying(true);
    const socket = getSocket();
    if (!socket.connected) socket.connect();
    setTimeout(() => setTrying(false), 4000);
  }

  if (!show) return null;
  return (
    <div role="status" className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-amber-300/30 bg-amber-300/10 px-4 py-2 text-center text-sm text-amber-300">
      <span className="inline-flex items-center gap-2">
        {online ? <RefreshCw aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" /> : <WifiOff aria-hidden="true" className="size-4" />}
        {online
          ? tr('Connection lost. Reconnecting… Your code edits are kept and will sync when you are back.')
          : tr('You are offline. Your code edits are kept and will sync when the connection returns.')}
      </span>
      {online && (
        <button type="button" onClick={retry} disabled={trying} className="rounded-lg border border-amber-300/40 px-2.5 py-0.5 text-xs font-medium hover:bg-amber-300/10 disabled:opacity-60">
          {trying ? tr('Trying…') : tr('Try now')}
        </button>
      )}
    </div>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  // On wide screens the room fills the window exactly, so the editor and chat scroll inside it.
  return (
    <main id="main" tabIndex={-1} data-quiet-bg className="flex min-h-dvh flex-col outline-none lg:h-dvh">
      {children}
    </main>
  );
}

function RoomHeader({
  session: s,
  online,
  connected,
  onChanged,
  onExpired,
}: {
  session: Session;
  online: string[];
  connected: boolean;
  onChanged: (s: Session) => void;
  onExpired: () => void;
}) {
  const tr = useT();
  const { confirm, dialog } = useAsk();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const isMentor = s.myRole === 'mentor';
  const open = s.status !== 'ended' && s.status !== 'cancelled';

  async function act(fn: () => Promise<Session>) {
    setBusy(true);
    setError(null);
    try {
      onChanged(await fn());
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <header className="flex flex-col gap-2 border-b border-line bg-ink-950/80 px-3 py-2 backdrop-blur sm:px-4 lg:min-h-14 lg:flex-row lg:items-center lg:justify-between lg:gap-4">
      <div className="flex min-w-0 items-center gap-3">
        <Link href="/dashboard" aria-label={tr('CodeDuet dashboard')} className="shrink-0 rounded-lg p-1 transition-opacity duration-fast hover:opacity-80">
          <LogoMark size={24} />
        </Link>
        <span aria-hidden="true" className="h-6 w-px shrink-0 bg-line" />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-[15px] font-semibold tracking-heading">{s.title}</h1>
            <StatusBadge status={s.status} />
          </div>
          <p className="truncate text-xs text-ink-500">
            {languageLabel[s.language]} · {formatDuration(s.durationMinutes)}
          </p>
        </div>
      </div>

      {s.status === 'live' && <JumpBar />}

      <div className="flex flex-wrap items-center gap-2">
        <People session={s} online={online} />
        {s.status === 'live' && <Countdown endsAt={s.endsAt} onZero={onExpired} />}
        {!connected && open && (
          <span className="text-xs text-amber-300" title={tr('Live updates paused; reconnecting')}>
            {tr('Reconnecting…')}
          </span>
        )}
        {isMentor && !s.student && s.joinCode && open && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={async () => {
              await navigator.clipboard.writeText(inviteUrl(s.joinCode!));
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
          >
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            {copied ? tr('Link copied') : tr('Copy invite link')}
          </Button>
        )}
        {isMentor && s.status === 'scheduled' && (
          <Button type="button" size="sm" disabled={busy} onClick={() => act(() => sessionsApi.start(s.id))}>
            <Play aria-hidden="true" />
            {tr('Start session')}
          </Button>
        )}
        {isMentor && s.status === 'live' && (
          <Button type="button" size="sm" variant="danger" disabled={busy} onClick={async () => (await confirm({ title: tr('End this session for both of you?'), action: tr('End for both'), danger: true })) && act(() => sessionsApi.end(s.id))}>
            <Square aria-hidden="true" />
            {tr('End session')}
          </Button>
        )}
        <Button asChild size="sm" variant="ghost">
          <Link href="/dashboard">
            <LogOut aria-hidden="true" />
            {tr('Leave room')}
          </Link>
        </Button>
        <DisplayMenu />
      </div>
      {dialog}
      {error && (
        <p role="alert" className="text-xs text-red-300 lg:basis-full">
          {tr(error)}
        </p>
      )}
    </header>
  );
}

// Code / Chat / Call / Board: jump to a panel (and bring it back from focus mode). Wide screens only;
// phones have the panel tabs instead.
function JumpBar() {
  const tr = useT();
  const items: { target: JumpTarget; label: string; keys: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { target: 'code', label: 'Code', keys: 'Alt+1', icon: Code2 },
    { target: 'chat', label: 'Chat', keys: 'Alt+2', icon: MessageSquare },
    { target: 'call', label: 'Call', keys: 'Alt+3', icon: Video },
    { target: 'board', label: 'Board', keys: 'Alt+W', icon: PenLine },
  ];
  return (
    <nav aria-label={tr('Jump to')} className="hidden items-center gap-0.5 rounded-xl border border-line bg-ink-900/70 p-0.5 lg:flex">
      {items.map((it) => (
        <button
          key={it.target}
          type="button"
          onClick={() => jumpTo(it.target)}
          title={`${tr(it.label)} (${it.keys})`}
          aria-keyshortcuts={it.keys}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs text-ink-300 transition-colors duration-fast hover:bg-ink-800 hover:text-ink-100"
        >
          <it.icon aria-hidden="true" className="size-3.5" />
          {tr(it.label)}
        </button>
      ))}
    </nav>
  );
}

function People({ session: s, online }: { session: Session; online: string[] }) {
  const tr = useT();
  const people = [
    { key: 'mentor', name: s.mentor.fullName, id: s.mentor.id, role: 'mentor' as const },
    { key: 'student', name: s.student?.fullName ?? tr('Student not joined'), id: s.student?.id ?? null, role: 'student' as const },
  ];
  return (
    <ul className="flex items-center gap-1.5" aria-label={tr('People in this session')}>
      {people.map((p) => {
        const here = p.id !== null && online.includes(p.id);
        return (
          <li key={p.key} className="flex h-8 items-center gap-1.5 rounded-full border border-line bg-ink-900/70 py-0.5 pl-0.5 pr-2.5 text-xs">
            <span className={p.id ? '' : 'opacity-40'}>
              <Avatar name={p.name} size={26} role={p.role} />
            </span>
            <span className={cn('max-w-[9rem] truncate', p.id ? 'text-ink-100' : 'text-ink-500')}>{p.name}</span>
            {p.key === 'student' && s.student?.isGuest && <GuestTag />}
            {p.id && (
              <span
                role="img"
                className={cn('size-2 rounded-full', here ? 'bg-success' : 'bg-ink-700')}
                title={here ? tr('In the room') : tr('Not in the room')}
                aria-label={here ? tr('in the room') : tr('not in the room')}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Countdown({ endsAt, onZero }: { endsAt: string; onZero: () => void }) {
  const tr = useT();
  const [left, setLeft] = useState(() => new Date(endsAt).getTime() - Date.now());
  useEffect(() => {
    const t = setInterval(() => {
      const ms = new Date(endsAt).getTime() - Date.now();
      setLeft(ms);
      if (ms <= 0) {
        clearInterval(t);
        // The server ends it at the limit; asking again shows the ended state.
        setTimeout(onZero, 1000);
      }
    }, 1000);
    return () => clearInterval(t);
  }, [endsAt, onZero]);
  const warn = left < 5 * 60_000;
  return (
    <span className={cn('inline-flex h-8 items-center rounded-lg border px-2.5 font-mono text-xs tabular-nums', warn ? 'border-amber-300/40 bg-amber-300/10 text-amber-300' : 'border-line bg-ink-900/70 text-ink-300')} title={tr('Time left')}>
      {formatClock(left)} {tr('left')}
    </span>
  );
}

// The three areas of the room: the shared editor, the video call and the chat; above them the
// shared agenda and, while live, the room toolbar (step 9A).
function Workspace({
  session: s,
  me,
  connected,
  onChanged,
  onSaved,
}: {
  session: Session;
  me: CollabUser | null;
  connected: boolean;
  onChanged: (s: Session) => void;
  onSaved: () => void;
}) {
  // The lobby (step 9B) comes first, once per tab; null until we know (sessionStorage is browser-only).
  const [entered, setEntered] = useState<boolean | null>(null);
  useEffect(() => {
    setEntered(passedLobby(s.id));
  }, [s.id]);
  const isMentor = s.myRole === 'mentor';
  const gate = isMentor && !s.student && <WaitingRoomPanel session={s} onChanged={onChanged} />;
  const guest = s.myRole === 'student' && s.student?.isGuest && <GuestBanner onSaved={onSaved} />;
  if (entered === null) return null;
  if (!entered) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
        {guest}
        {gate}
        <Lobby session={s} onEnter={() => setEntered(true)} />
      </div>
    );
  }
  return (
    <LiveWorkspace
      session={s}
      me={me}
      connected={connected}
      onChanged={onChanged}
      top={
        <>
          {guest}
          {gate}
        </>
      }
    />
  );
}

// The chat's height below the call (null = share the column), remembered per browser. Dragging
// the bar between the call and the chat sets it; the column scrolls when the chat is tall.
const CHAT_H_KEY = 'cd_room_chat_h';
const CHAT_H_MIN = 208;
function useChatHeight() {
  const [h, setH] = useState<number | null>(null);
  useEffect(() => {
    const saved = Number(localStorage.getItem(CHAT_H_KEY));
    if (saved >= CHAT_H_MIN) setH(saved);
  }, []);
  const set = useCallback((v: number | null) => {
    const next = v === null ? null : Math.round(Math.max(CHAT_H_MIN, Math.min(window.innerHeight * 1.5, v)));
    setH(next);
    if (next === null) localStorage.removeItem(CHAT_H_KEY);
    else localStorage.setItem(CHAT_H_KEY, String(next));
  }, []);
  return [h, set] as const;
}

// A taller chat scrolls the side column, so the call moves up and the whole chat (with its message
// box) stays on screen.
function keepChatInView(chat: HTMLElement | null) {
  requestAnimationFrame(() => {
    const column = chat?.parentElement;
    if (column) column.scrollTop = column.scrollHeight;
  });
}

// The bar between the call and the chat: drag it up for a taller chat, or use the arrow keys.
function ChatHeightBar({ height, onHeight, chatRef }: { height: number | null; onHeight: (h: number | null) => void; chatRef: React.RefObject<HTMLDivElement | null> }) {
  const tr = useT();
  const start = useRef<{ y: number; h: number } | null>(null);
  const current = () => height ?? chatRef.current?.getBoundingClientRect().height ?? CHAT_H_MIN;
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="horizontal"
      aria-label={tr('Resize the chat')}
      aria-valuenow={Math.round(height ?? CHAT_H_MIN)}
      title={tr('Drag up for a taller chat. Double-click to reset.')}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { y: e.clientY, h: current() };
      }}
      onPointerMove={(e) => {
        if (!start.current) return;
        onHeight(start.current.h + (start.current.y - e.clientY));
      }}
      onPointerUp={() => (start.current = null)}
      onPointerCancel={() => (start.current = null)}
      onDoubleClick={() => onHeight(null)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 120 : 40;
        if (e.key === 'ArrowUp') onHeight(current() + step);
        else if (e.key === 'ArrowDown') onHeight(current() - step);
        else if (e.key === 'Home' || e.key === 'End') onHeight(null);
        else return;
        e.preventDefault();
      }}
      className="group relative hidden h-3 shrink-0 cursor-row-resize touch-none select-none outline-none lg:block"
    >
      <span aria-hidden="true" className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-line transition-colors duration-fast group-hover:bg-accent/60 group-focus-visible:bg-accent" />
      <span aria-hidden="true" className="absolute left-1/2 top-1/2 h-1.5 w-10 -translate-x-1/2 -translate-y-1/2 rounded-full bg-line-strong transition-colors duration-fast group-hover:bg-accent/70 group-focus-visible:bg-accent" />
    </div>
  );
}

const SIDE_KEY = 'cd_room_side';
const SIDE_MIN = 300;
const SIDE_MAX = 640;
const SIDE_DEFAULT = 380;

// The width of the call-and-chat column, remembered per browser.
function useSideWidth() {
  const [side, setSide] = useState(SIDE_DEFAULT);
  useEffect(() => {
    const saved = Number(localStorage.getItem(SIDE_KEY));
    if (saved >= SIDE_MIN && saved <= SIDE_MAX) setSide(saved);
  }, []);
  const set = useCallback((w: number) => {
    const v = Math.round(Math.max(SIDE_MIN, Math.min(SIDE_MAX, w)));
    setSide(v);
    localStorage.setItem(SIDE_KEY, String(v));
  }, []);
  return [side, set] as const;
}

function LiveWorkspace({ session: s, me, connected, onChanged, top }: { session: Session; me: CollabUser | null; connected: boolean; onChanged: (s: Session) => void; top: React.ReactNode }) {
  const tr = useT();
  const waiting = s.status === 'scheduled';
  const live = s.status === 'live';
  const chat = useChat(s.id, true);
  const share = useShareToChat(chat);
  const room = useClassroom(s.id, connected);
  const laser = useLaser(s.id);
  const bookmarks = useBookmarks(s.id);
  const [focus, setFocus] = useState(false);
  // The whiteboard's focus mode (phase 5): the board fills the window and the call floats as a tile.
  const [boardFocus, setBoardFocus] = useState(false);
  useEffect(() => {
    const on = (e: Event) => setBoardFocus(Boolean((e as CustomEvent<boolean>).detail));
    window.addEventListener('codeduet:board-focus', on);
    return () => window.removeEventListener('codeduet:board-focus', on);
  }, []);
  const [laserOn, setLaserOn] = useState(false);
  const isMentor = s.myRole === 'mentor';
  // Step 9L: on a phone one panel shows at a time, and the code is a view that follows the other person.
  const narrow = useNarrow();
  const [tab, setTab] = useState<MobileTab>('code');
  const [typeHere, setTypeHere] = useState(false);
  const unread = useUnread(chat.messages.length, narrow && tab === 'chat');
  const show = (t: MobileTab) => (!narrow || tab === t ? '' : 'hidden');
  const [side, setSide] = useSideWidth();
  const grid = useRef<HTMLDivElement>(null);
  // The chat can take the whole side column (the call keeps running, hidden), or be made taller.
  const [chatBig, setChatBig] = useState(false);
  const [chatH, setChatH] = useChatHeight();
  const chatRef = useRef<HTMLDivElement>(null);
  // After each new height is drawn (and when the room opens with a saved one).
  useEffect(() => {
    if (chatH !== null) keepChatInView(chatRef.current);
  }, [chatH]);

  // Jumps: show the panel (leave focus mode, switch the phone tab), then put the keyboard in it.
  useEffect(() => {
    const onJump = (e: Event) => {
      const target = (e as CustomEvent<JumpTarget>).detail;
      if (target !== 'code' && target !== 'board') setFocus(false);
      if (narrow) setTab(target === 'board' ? 'code' : target);
      window.setTimeout(() => {
        if (target === 'code') (document.querySelector('.monaco-editor textarea') as HTMLElement | null)?.focus();
        if (target === 'chat') (document.querySelector('textarea[aria-label="Message"]') as HTMLElement | null)?.focus();
        if (target === 'call') {
          const call = document.getElementById('panel-call');
          call?.scrollIntoView({ block: 'nearest' });
          (call?.querySelector('button') as HTMLElement | null)?.focus();
        }
        if (target === 'board') (document.querySelector('[data-room-board]') as HTMLElement | null)?.click();
      }, 60);
    };
    window.addEventListener('codeduet:jump', onJump);
    return () => window.removeEventListener('codeduet:jump', onJump);
  }, [narrow]);

  const split = !narrow && !focus;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-3">
      {top}
      {/* Open while planning; folded once live, so the code and the chat get the room. */}
      <AgendaBar key={`agenda-${s.status}`} session={s} defaultOpen={waiting} />
      <GoalsBar key={`goals-${s.status}`} session={s} defaultOpen={waiting} />
      <InterviewBar session={s} />
      {live && me && (
        <RoomToolbar session={s} meId={me.id} room={room} bookmarks={bookmarks} focus={focus} onFocus={setFocus} laser={laserOn} onLaser={setLaserOn} />
      )}
      {narrow && <MobileTabs tab={tab} onTab={setTab} unread={unread} />}
      <div
        ref={grid}
        className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-rows-[minmax(0,1fr)]"
        style={split ? { gridTemplateColumns: `minmax(0,1fr) 6px ${side}px`, columnGap: '6px' } : undefined}
      >
        <div className={cn('flex min-h-0 min-w-0 flex-col gap-2', show('code'))} id="panel-code" role={narrow ? 'tabpanel' : undefined} aria-labelledby={narrow ? 'tab-code' : undefined}>
          {narrow && live && me && (
            <div className="flex items-center justify-between gap-2 text-xs text-ink-300">
              <span>{typeHere ? tr('You can type. The view stays where you are.') : tr('Watching: the code follows the other person.')}</span>
              <Button type="button" size="sm" variant="secondary" onClick={() => setTypeHere((v) => !v)} aria-pressed={typeHere}>
                {typeHere ? tr('Watch') : tr('Type here')}
              </Button>
            </div>
          )}
          {waiting || !me ? (
            <WaitingCard session={s} onChanged={onChanged} />
          ) : (
            <section className="flex min-h-[60vh] min-w-0 flex-col rounded-2xl border border-line bg-ink-900/70 p-3 lg:min-h-0 lg:overflow-y-auto" aria-label={tr('Shared editor')}>
              <CodeEditor
                session={s}
                me={me}
                live
                onShare={share}
                control={room.state.control}
                laser={{
                  mine: isMentor,
                  on: laserOn,
                  spot: laser.spot,
                  send: laser.send,
                }}
                overlay={<ReactionLayer session={s} reactions={room.reactions} />}
                watch={narrow && !typeHere}
              />
            </section>
          )}
        </div>
        {split && <Resizer side={side} onSide={setSide} grid={grid} />}
        {/* Hidden, not removed, in focus mode: the call keeps running (and can float, picture-in-picture). */}
        {/* Scrolls when the window is short, so the chat always keeps room for messages. */}
        {/* In the board's focus mode the call is a small tile floating over the board (moved with CSS only, so it keeps running). */}
        <div className={cn('flex min-h-0 flex-col gap-3 lg:overflow-y-auto', !boardFocus && (focus || (narrow && tab === 'code')) && 'hidden')}>
          <div
            className={cn('flex flex-col gap-3', boardFocus ? 'fixed bottom-16 right-4 z-[60] w-64 rounded-2xl border border-line bg-ink-900 p-2 shadow-float sm:w-80' : show('call'), chatBig && !boardFocus && !narrow && 'hidden')}
            id="panel-call"
            role={narrow && !boardFocus ? 'tabpanel' : undefined}
            aria-labelledby={narrow && !boardFocus ? 'tab-call' : undefined}
          >
            <VideoCall session={s} meId={me?.id ?? null} />
            {live && !boardFocus && <CaptionStrip session={s} meId={me?.id ?? null} live={live} />}
          </div>
          {!narrow && !chatBig && !boardFocus && <ChatHeightBar height={chatH} onHeight={setChatH} chatRef={chatRef} />}
          <div
            ref={chatRef}
            className={cn('flex min-h-0 flex-col', chatH === null || chatBig || narrow ? 'lg:flex-1' : 'lg:shrink-0', boardFocus ? 'hidden' : show('chat'))}
            style={!narrow && !chatBig && chatH !== null ? { height: chatH } : undefined}
            id="panel-chat"
            role={narrow ? 'tabpanel' : undefined}
            aria-labelledby={narrow ? 'tab-chat' : undefined}
          >
            <ChatPanel session={s} meId={me?.id ?? null} chat={chat} live big={narrow ? undefined : { on: chatBig, toggle: () => setChatBig((v) => !v) }} />
          </div>
        </div>
      </div>
    </div>
  );
}

// The handle between the editor and the side column: drag it, or focus it and use the arrow keys.
function Resizer({ side, onSide, grid }: { side: number; onSide: (w: number) => void; grid: React.RefObject<HTMLDivElement | null> }) {
  const tr = useT();
  const [dragging, setDragging] = useState(false);
  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
  }
  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!dragging || !grid.current) return;
    const r = grid.current.getBoundingClientRect();
    onSide(r.right - e.clientX - 3);
  }
  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const step = e.shiftKey ? 80 : 24;
    const next = e.key === 'ArrowLeft' ? side + step : e.key === 'ArrowRight' ? side - step : e.key === 'Home' ? SIDE_MAX : e.key === 'End' ? SIDE_MIN : null;
    if (next === null) return;
    e.preventDefault();
    onSide(next);
  }
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={tr('Resize the call and chat column')}
      aria-valuenow={side}
      aria-valuemin={SIDE_MIN}
      aria-valuemax={SIDE_MAX}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => setDragging(false)}
      onPointerCancel={() => setDragging(false)}
      onDoubleClick={() => onSide(SIDE_DEFAULT)}
      onKeyDown={onKeyDown}
      title={tr('Drag to resize. Double-click to reset.')}
      className="group relative hidden cursor-col-resize touch-none select-none rounded-full outline-none lg:block"
    >
      <span aria-hidden="true" className={cn('absolute inset-y-0 left-1/2 w-px -translate-x-1/2 transition-colors duration-fast', dragging ? 'bg-accent' : 'bg-line group-hover:bg-accent/60 group-focus-visible:bg-accent')} />
      <span aria-hidden="true" className={cn('absolute left-1/2 top-1/2 h-10 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full transition-colors duration-fast', dragging ? 'bg-accent' : 'bg-line-strong group-hover:bg-accent/70 group-focus-visible:bg-accent')} />
    </div>
  );
}

// Before the start: the mentor gets the invite link and a start button; the student sees who they
// are waiting for and when.
function WaitingCard({ session: s, onChanged }: { session: Session; onChanged: (s: Session) => void }) {
  const tr = useT();
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isMentor = s.myRole === 'mentor';
  const link = s.joinCode ? inviteUrl(s.joinCode) : null;

  async function start() {
    setBusy(true);
    setError(null);
    try {
      onChanged(await sessionsApi.start(s.id));
    } catch (err) {
      setError((err as ApiError).message);
      setBusy(false);
    }
  }

  return (
    <section aria-label={tr('Shared editor')} className="relative flex min-h-[60vh] flex-1 items-center justify-center overflow-hidden rounded-2xl border border-line bg-ink-900/70 p-6 lg:min-h-0">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,rgb(var(--mentor)/0.12),transparent_60%)]" />
      <div className="relative flex w-full max-w-md flex-col items-center gap-5 text-center">
        <div className="flex items-center -space-x-2" aria-hidden="true">
          <Avatar name={s.mentor.fullName} size={48} role="mentor" className="rounded-full ring-4 ring-ink-900" />
          <Avatar name={s.student?.fullName ?? '?'} size={48} role="student" className={cn('rounded-full ring-4 ring-ink-900', !s.student && 'opacity-40')} />
        </div>
        <div className="flex flex-col gap-1.5">
          <h2 className="text-xl font-semibold tracking-heading">
            {isMentor ? (s.student ? tr('{0} is here', s.student.fullName) : tr('Invite your student')) : tr('Waiting for {0}', s.mentor.fullName)}
          </h2>
          <p className="text-sm leading-relaxed text-ink-300">
            {isMentor
              ? s.student
                ? tr('Scheduled for {0}. Start when you are both ready; the {1} editor opens for both of you.', formatWhen(s.scheduledAt), languageLabel[s.language])
                : tr('Send this link. When they open it, they join this session.')
              : tr('Scheduled for {0}. The {1} editor opens as soon as your mentor starts the session.', formatWhen(s.scheduledAt), languageLabel[s.language])}
          </p>
        </div>
        {isMentor && !s.student && link && (
          <div className="flex w-full gap-2">
            <Input readOnly value={link} aria-label={tr('Invite link')} onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" />
            <Button
              type="button"
              variant="secondary"
              onClick={async () => {
                await navigator.clipboard.writeText(link);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
            >
              {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
              {copied ? tr('Copied') : tr('Copy')}
            </Button>
          </div>
        )}
        {isMentor ? (
          <Button type="button" size="lg" loading={busy} onClick={() => void start()}>
            <Play aria-hidden="true" />
            {tr('Start now')}
          </Button>
        ) : (
          <p className="inline-flex items-center gap-2 text-sm text-ink-300" role="status">
            <span aria-hidden="true" className="size-2 animate-pulse rounded-full bg-success motion-reduce:animate-none" />
            {tr('Keep this tab open.')}
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs text-red-300">
            {tr(error)}
          </p>
        )}
      </div>
    </section>
  );
}

type MobileTab = 'code' | 'call' | 'chat';

// Below the lg breakpoint (1024px), where the room stacks into one column.
function useNarrow() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023.98px)');
    const update = () => setNarrow(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return narrow;
}

// Messages that arrived while the chat tab was not showing.
function useUnread(count: number, reading: boolean) {
  const [seen, setSeen] = useState(count);
  useEffect(() => {
    if (reading) setSeen(count);
  }, [reading, count]);
  return Math.max(0, count - seen);
}

function MobileTabs({ tab, onTab, unread }: { tab: MobileTab; onTab: (t: MobileTab) => void; unread: number }) {
  const tr = useT();
  const tabs: [MobileTab, string, React.ComponentType<{ className?: string }>][] = [
    ['code', 'Code', Code2],
    ['call', 'Call', Video],
    ['chat', 'Chat', MessageSquare],
  ];
  const move = (e: React.KeyboardEvent, i: number) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = tabs[(i + step + tabs.length) % tabs.length][0];
    onTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  };
  return (
    <div role="tablist" aria-label={tr('Room panels')} className="sticky top-0 z-20 grid grid-cols-3 gap-1 rounded-xl border border-line bg-ink-900/90 p-1 backdrop-blur">
      {tabs.map(([id, label, Icon], i) => (
        <button
          key={id}
          id={`tab-${id}`}
          type="button"
          role="tab"
          aria-selected={tab === id}
          aria-controls={`panel-${id}`}
          tabIndex={tab === id ? 0 : -1}
          onClick={() => onTab(id)}
          onKeyDown={(e) => move(e, i)}
          className={cn('inline-flex h-10 items-center justify-center gap-1.5 rounded-lg px-3 text-sm transition-colors duration-fast', tab === id ? 'bg-ink-800 font-medium text-ink-100' : 'text-ink-300 hover:text-ink-100')}
        >
          <Icon aria-hidden="true" className="size-4" />
          {tr(label)}
          {id === 'chat' && unread > 0 && (
            <span className="rounded-full bg-accent px-1.5 text-[11px] font-semibold text-ink-950">
              {unread}
              <span className="sr-only"> {tr('new')}</span>
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

// "Share selection" in the editor posts the code as a chat message.
function useShareToChat(chat: ChatState) {
  const { send } = chat;
  return useCallback((code: string, language: Session['language']) => send({ kind: 'code', body: code, codeLanguage: language }), [send]);
}

function ChatPanel({ session, meId, chat, live, big }: { session: Session; meId: string | null; chat: ChatState; live: boolean; big?: { on: boolean; toggle: () => void } }) {
  const tr = useT();
  return (
    <section className="flex h-[28rem] min-h-0 flex-col gap-2 rounded-2xl border border-line bg-ink-900/70 p-3 lg:h-auto lg:min-h-[13rem] lg:flex-1" aria-label={tr('Chat')}>
      <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.12em] text-ink-500">
        <MessageSquare aria-hidden="true" className="size-3.5" />
        {tr('Chat')}
        {big && (
          <button
            type="button"
            onClick={big.toggle}
            aria-pressed={big.on}
            title={big.on ? tr('Show the video again') : tr('Expand the chat (the call keeps running)')}
            className="ml-auto inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium normal-case tracking-normal text-ink-300 outline-none hover:bg-ink-800 hover:text-ink-100 focus-visible:ring-2 focus-visible:ring-accent"
          >
            {big.on ? <Minimize2 aria-hidden="true" className="size-3.5" /> : <Maximize2 aria-hidden="true" className="size-3.5" />}
            {big.on ? tr('Show video') : tr('Expand')}
          </button>
        )}
      </h2>
      <Chat session={session} meId={meId} chat={chat} live={live} />
    </section>
  );
}

const ENDED_VIEWS = [
  { id: 'code', label: 'Final code' },
  { id: 'replay', label: 'Replay' },
  { id: 'recap', label: 'AI recap' },
  { id: 'practice', label: 'Practice' },
  { id: 'transcript', label: 'Transcript' },
  { id: 'interview', label: 'Interview' },
] as const;
type EndedView = (typeof ENDED_VIEWS)[number]['id'];

const sectionCls = 'flex min-h-[40vh] min-w-0 flex-col gap-3 overflow-y-auto rounded-2xl border border-line bg-ink-900/70 p-4 lg:min-h-0';
const sectionTitle = 'text-xs font-semibold uppercase tracking-[0.12em] text-ink-500';

// After the session: a short summary, then the final code (read-only) with its snapshots, a
// replay of how the code and chat went, or the AI recap.
function Ended({ session: s, me, onSaved }: { session: Session; me: CollabUser | null; onSaved: () => void }) {
  const tr = useT();
  const chat = useChat(s.id, false);
  const [view, setView] = useState<EndedView>('code');
  const [startAt, setStartAt] = useState(0);
  // A bookmark link (?view=replay&t=<ms>) opens the replay at that moment.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const v = q.get('view');
    if (v === 'replay' || v === 'recap' || v === 'practice' || v === 'transcript' || v === 'interview') setView(v);
    const t = Number(q.get('t'));
    if (Number.isFinite(t) && t > 0) setStartAt(t);
  }, []);
  const ran = s.startedAt && s.endedAt ? Math.max(1, Math.round((new Date(s.endedAt).getTime() - new Date(s.startedAt).getTime()) / 60_000)) : null;
  // The Interview tab (step 9G) only for a session that had one.
  const [hadInterview, setHadInterview] = useState(s.template === 'mock_interview');
  useEffect(() => {
    let alive = true;
    interviewApi
      .get(s.id)
      .then((r) => alive && setHadInterview(Boolean(r.interview)))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [s.id]);
  const views = ENDED_VIEWS.filter((v) => v.id !== 'interview' || hadInterview);
  // The other person in the session, for "Report or block".
  const other = me?.id === s.mentor.id ? s.student : me ? s.mentor : null;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-3">
      <div className="flex flex-col gap-4 rounded-2xl border border-line bg-ink-900/70 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h2 className="text-xl font-semibold tracking-heading">{tr('Session ended')}</h2>
            <p className="text-sm text-ink-300">
              {s.startedAt ? formatWhen(s.startedAt) : formatWhen(s.scheduledAt)}
              {ran !== null && tr(' · ran {0}', formatDuration(ran))}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="secondary">
              <Link href={`/session/${s.id}/export`}>{tr('Export')}</Link>
            </Button>
            <Button asChild>
              <Link href="/dashboard">{tr('Back to dashboard')}</Link>
            </Button>
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <RateSession sessionId={s.id} />
          {other ? <ReportBlock userId={other.id} name={other.fullName} sessionId={s.id} /> : null}
        </div>
        <div className="-mx-1 overflow-x-auto px-1">
          <div className="inline-flex gap-0.5 rounded-xl border border-line bg-ink-950/60 p-0.5" role="tablist" aria-label={tr('What to show')}>
            {views.map((v) => (
              <button
                key={v.id}
                type="button"
                role="tab"
                aria-selected={view === v.id}
                onClick={() => setView(v.id)}
                className={cn('h-8 whitespace-nowrap rounded-lg px-3 text-sm transition-colors duration-fast', view === v.id ? 'bg-ink-800 font-medium text-ink-100' : 'text-ink-300 hover:text-ink-100')}
              >
                {tr(v.label)}
              </button>
            ))}
          </div>
        </div>
      </div>
      {s.myRole === 'student' && s.student?.isGuest && <GuestBanner onSaved={onSaved} />}
      <GoalsBar session={s} tickOnly />
      <AgendaBar session={s} readOnly />
      {view === 'replay' ? (
        <Replay session={s} meId={me?.id ?? null} startAt={startAt} />
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_380px] lg:grid-rows-[minmax(0,1fr)]">
          {view === 'code' && me && (
            <section className="flex min-h-[60vh] min-w-0 flex-col rounded-2xl border border-line bg-ink-900/70 p-3 lg:min-h-0" aria-label={tr('Final code')}>
              <CodeEditor session={s} me={me} live={false} />
            </section>
          )}
          {(view === 'practice' || view === 'transcript') && (
            <section className={sectionCls} aria-label={view === 'practice' ? tr('Practice problems') : tr('Transcript')}>
              <h2 className={sectionTitle}>{view === 'practice' ? tr('Practice problems') : tr('Transcript')}</h2>
              {view === 'practice' ? <Practice session={s} /> : <Transcript session={s} />}
            </section>
          )}
          {view === 'interview' && (
            <section className={sectionCls} aria-label={tr('Interview report')}>
              <h2 className={sectionTitle}>{tr('Interview report')}</h2>
              <InterviewReport session={s} />
            </section>
          )}
          {view === 'recap' && (
            <section className={sectionCls} aria-label={tr('AI recap')}>
              <h2 className={sectionTitle}>{tr('AI recap')}</h2>
              <Recap session={s} />
            </section>
          )}
          <ChatPanel session={s} meId={me?.id ?? null} chat={chat} live={false} />
        </div>
      )}
    </div>
  );
}

function Over({ session: s }: { session: Session }) {
  const tr = useT();
  return (
    <div className="grid flex-1 place-items-center p-6">
      <EmptyState
        kind="calendar"
        title={tr('Session cancelled')}
        body={tr('Was scheduled for {0}', formatWhen(s.scheduledAt))}
        action={
          <Button asChild>
            <Link href="/dashboard">{tr('Back to dashboard')}</Link>
          </Button>
        }
        className="w-full max-w-md"
      />
    </div>
  );
}

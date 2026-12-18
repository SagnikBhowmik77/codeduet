'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { chatApi, MAX_CHAT_FILE, type ChatMessage, type Session } from '@/lib/api';
import { LANGUAGE_INFO, LANGUAGES, type Language } from '@/lib/languages';
import type { ChatDraft, ChatState } from '@/lib/chat';
import { useT } from '@/lib/i18n';

const MAX_TEXT = 4000;
const MAX_CODE = 8000;
const NEAR_BOTTOM_PX = 80;
const GROUP_GAP_MS = 5 * 60_000; // a new name line after this long, even from the same person

type CodeLanguage = Language | 'plaintext';
const CODE_LANGUAGES: { value: CodeLanguage; label: string }[] = [
  ...LANGUAGES.map((l) => ({ value: l, label: LANGUAGE_INFO[l].label })),
  { value: 'plaintext', label: 'Plain text' },
];

function time(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function fullTime(iso: string) {
  return new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

// The session chat: messages with timestamps, system notes, code snippets, typing indicator.
// With live = false (the session is over) it is a read-only transcript.
export function Chat({
  session: s,
  meId,
  chat,
  live,
  emptyText,
}: {
  session: Session;
  meId: string | null;
  chat: ChatState;
  live: boolean;
  emptyText?: string; // what to say when there are no messages (the default suits the live and ended views)
}) {
  const tr = useT();
  const listRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const restoreFrom = useRef<number | null>(null); // distance from the bottom to keep after loading older ones
  const lastCount = useRef(0);
  const [unseen, setUnseen] = useState(0);

  const people: Record<string, { name: string; role: 'mentor' | 'student' }> = { [s.mentor.id]: { name: s.mentor.fullName, role: 'mentor' } };
  if (s.student) people[s.student.id] = { name: s.student.fullName, role: 'student' };

  // Keep the newest message in view, unless the reader has scrolled up to read older ones.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (restoreFrom.current !== null) {
      el.scrollTop = el.scrollHeight - restoreFrom.current;
      restoreFrom.current = null;
      lastCount.current = chat.messages.length;
      return;
    }
    const added = chat.messages.length - lastCount.current;
    lastCount.current = chat.messages.length;
    if (added <= 0) return;
    const last = chat.messages[chat.messages.length - 1];
    if (atBottom.current || last?.senderId === meId) {
      el.scrollTop = el.scrollHeight;
      setUnseen(0);
    } else {
      setUnseen((n) => n + added);
    }
  }, [chat.messages, meId]);

  // Messages grow after they render (code gets coloured); stay pinned to the end if we were there.
  useEffect(() => {
    const el = listRef.current;
    const content = el?.querySelector('ol');
    if (!el || !content) return;
    const ro = new ResizeObserver(() => {
      if (atBottom.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(content);
    return () => {
      ro.disconnect();
    };
  }, []);

  function onScroll() {
    const el = listRef.current;
    if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    if (atBottom.current) setUnseen(0);
  }

  function jumpToEnd() {
    const el = listRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    setUnseen(0);
  }

  async function loadOlder() {
    const el = listRef.current;
    if (el) restoreFrom.current = el.scrollHeight - el.scrollTop;
    await chat.loadOlder();
  }

  // My own id shows up here when I have the room open in another tab; leave it out.
  const typingNames = chat.typing.filter((id) => id !== meId).map((id) => people[id]?.name ?? 'Someone');

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="relative min-h-0 flex-1">
        <div
          ref={listRef}
          onScroll={onScroll}
          className="absolute inset-0 overflow-y-auto rounded-lg pr-1 outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
          // Focusable, so the history can be scrolled with the keyboard.
          tabIndex={0}
          role="log"
          aria-live="polite"
          aria-label={tr("Chat messages")}
        >
          {chat.hasMore && (
            <div className="flex justify-center py-2">
              <button onClick={loadOlder} disabled={chat.loadingOlder} className="rounded-full border border-ink-700 px-3 py-1 text-[11px] text-ink-300 hover:border-ink-500 disabled:opacity-60">
                {chat.loadingOlder ? tr("Loading…") : tr("Show earlier messages")}
              </button>
            </div>
          )}
          {chat.loading && <p className="p-3 text-center text-xs text-ink-500">{tr("Loading the chat…")}</p>}
          {!chat.loading && chat.messages.length === 0 && !chat.error && (
            <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
              <span aria-hidden="true" className="grid size-10 place-items-center rounded-xl border border-line bg-ink-800/50 text-ink-500">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                </svg>
              </span>
              <p className="max-w-[16rem] text-xs leading-relaxed text-ink-500">
                {emptyText ?? (live ? tr("No messages yet. Say hello, or share code from the editor.") : tr("No messages were sent in this session."))}
              </p>
            </div>
          )}
          <ol className="flex flex-col gap-1 py-1">
            {chat.messages.map((m, i) => {
              const prev = chat.messages[i - 1];
              const grouped =
                prev && prev.kind !== 'system' && m.kind !== 'system' && prev.senderId === m.senderId && Date.parse(m.createdAt) - Date.parse(prev.createdAt) < GROUP_GAP_MS;
              return <MessageRow key={m.id} sessionId={s.id} message={m} mine={m.senderId === meId} sender={m.senderId ? people[m.senderId] : undefined} grouped={Boolean(grouped)} />;
            })}
          </ol>
        </div>
        {unseen > 0 && (
          <button
            onClick={jumpToEnd}
            className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-mentor px-3 py-1 text-[11px] font-medium text-ink-950 shadow-lg"
          >
            {unseen === 1 ? tr("1 new message") : tr("{0} new messages", unseen)} ↓
          </button>
        )}
      </div>

      <p className="h-5 px-1 text-[11px] text-ink-500" aria-live="polite">
        {live && typingNames.length > 0 && tr("{0} {1} typing…", typingNames.join(' and '), typingNames.length > 1 ? 'are' : 'is')}
      </p>
      {chat.error && <p role="alert" className="px-1 pb-1 text-[11px] text-red-300">{tr(chat.error)}</p>}

      {live ? (
        <Composer defaultLanguage={s.language} send={chat.send} upload={chat.upload} onType={chat.noteTyping} />
      ) : (
        <p className="rounded-lg border border-ink-800 bg-ink-950 px-3 py-2 text-center text-xs text-ink-500">{tr("The session has ended; the chat is read-only.")}</p>
      )}
    </div>
  );
}

function MessageRow({
  sessionId,
  message: m,
  mine,
  sender,
  grouped,
}: {
  sessionId: string;
  message: ChatMessage;
  mine: boolean;
  sender?: { name: string; role: 'mentor' | 'student' };
  grouped: boolean;
}) {
  const tr = useT();
  if (m.kind === 'system') {
    return (
      <li className="my-1 flex justify-center px-2">
        <span className="rounded-full bg-ink-800/70 px-2.5 py-0.5 text-center text-[11px] text-ink-300">
          {m.body} <time dateTime={m.createdAt} title={fullTime(m.createdAt)} className="text-ink-500">· {time(m.createdAt)}</time>
        </span>
      </li>
    );
  }
  const nameColor = sender?.role === 'mentor' ? 'text-mentor' : sender?.role === 'student' ? 'text-student' : 'text-ink-300';
  return (
    <li className={`flex flex-col ${mine ? 'items-end' : 'items-start'} ${grouped ? '' : 'mt-2'}`}>
      {!grouped && (
        <div className={`mb-0.5 flex items-baseline gap-1.5 px-1 text-[11px] ${mine ? 'flex-row-reverse' : ''}`}>
          <span className={`font-medium ${nameColor}`}>{mine ? tr("You") : (sender?.name ?? tr("Former member"))}</span>
          <time dateTime={m.createdAt} title={fullTime(m.createdAt)} className="text-ink-500">
            {time(m.createdAt)}
          </time>
        </div>
      )}
      {m.kind === 'file' && m.attachment ? (
        <FileBubble sessionId={sessionId} message={m} mine={mine} />
      ) : m.kind === 'code' ? (
        <CodeBlock code={m.body} language={m.codeLanguage ?? 'plaintext'} mine={mine} />
      ) : (
        <p
          title={grouped ? fullTime(m.createdAt) : undefined}
          className={`max-w-[88%] whitespace-pre-wrap break-words rounded-2xl px-3 py-1.5 text-sm ${mine ? 'rounded-br-md bg-mentor/20 text-ink-100' : 'rounded-bl-md bg-ink-800 text-ink-100'}`}
        >
          {m.body}
        </p>
      )}
    </li>
  );
}

function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const FILE_ICONS: [RegExp, string][] = [
  [/^application\/pdf$/, 'PDF'],
  [/^application\/zip$/, 'ZIP'],
  [/^(text\/markdown)$/, 'MD'],
  [/^(text\/csv)$/, 'CSV'],
  [/json$/, 'JSON'],
];

// A shared file (step 9I). Files sit in private storage: each view asks the server for a link
// that works for 10 minutes. Images show in place; other files open or download on click.
function FileBubble({ sessionId, message: m, mine }: { sessionId: string; message: ChatMessage; mine: boolean }) {
  const tr = useT();
  const a = m.attachment!;
  const isImage = a.type.startsWith('image/');
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const retried = useRef(false);

  useEffect(() => {
    if (!isImage) return;
    let alive = true;
    chatApi
      .fileLink(sessionId, m.id)
      .then((r) => {
        if (alive) setUrl(r.url);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [sessionId, m.id, isImage]);

  async function open() {
    // Opened before the request so the browser does not treat it as an unasked pop-up.
    const w = window.open('', '_blank');
    try {
      const r = await chatApi.fileLink(sessionId, m.id);
      if (w) {
        w.opener = null;
        w.location.href = r.url;
      } else {
        window.location.href = r.url;
      }
    } catch {
      w?.close();
      setFailed(true);
    }
  }

  const caption = m.body !== a.name ? m.body : null;
  const icon = FILE_ICONS.find(([re]) => re.test(a.type))?.[1] ?? (a.type.startsWith('text/') ? 'TXT' : 'FILE');
  const frame = `max-w-[88%] overflow-hidden rounded-2xl border ${mine ? 'rounded-br-md border-mentor/40 bg-mentor/10' : 'rounded-bl-md border-ink-700 bg-ink-800'}`;
  return (
    <div className={frame}>
      {isImage ? (
        <button onClick={() => void open()} title={tr("Open {0} full size", a.name)} className="block bg-ink-950">
          {url && !failed ? (
            // eslint-disable-next-line @next/next/no-img-element -- a short-lived signed link, not a static asset
            <img
              src={url}
              alt={caption ?? a.name}
              className="max-h-64 w-auto max-w-full object-contain"
              onError={() => {
                // The link ran out (the page was open a long time): ask for a fresh one once.
                if (retried.current) return setFailed(true);
                retried.current = true;
                chatApi.fileLink(sessionId, m.id).then((r) => setUrl(r.url), () => setFailed(true));
              }}
            />
          ) : (
            <span className="flex h-24 w-48 items-center justify-center text-[11px] text-ink-500">{failed ? tr("Could not load the image") : tr("Loading image…")}</span>
          )}
        </button>
      ) : (
        <button onClick={() => void open()} title={tr("Open {0}", a.name)} className="flex w-64 max-w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-ink-700/40">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-ink-950 font-mono text-[10px] font-semibold text-ink-300">{icon}</span>
          <span className="min-w-0">
            <span className="block truncate text-sm text-ink-100">{a.name}</span>
            <span className="block text-[11px] text-ink-500">
              {fileSize(a.size)} · {failed ? tr("could not open, try again") : tr("click to open")}
            </span>
          </span>
        </button>
      )}
      {caption && <p className="whitespace-pre-wrap break-words px-3 py-1.5 text-sm text-ink-100">{caption}</p>}
    </div>
  );
}

// A shared piece of code, syntax-coloured by Monaco once it has loaded (plain text until then).
function CodeBlock({ code, language, mine }: { code: string; language: string; mine: boolean }) {
  const tr = useT();
  const [html, setHtml] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    // Loaded on demand: Monaco only runs in the browser.
    import('@/lib/monaco')
      .then((m) => m.colorize(code, language))
      .then((out) => {
        if (alive) setHtml(out);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [code, language]);

  const label = CODE_LANGUAGES.find((l) => l.value === language)?.label ?? language;
  return (
    <figure className={`w-full max-w-[94%] overflow-hidden rounded-lg border ${mine ? 'border-mentor/40' : 'border-ink-700'} bg-ink-950`}>
      <figcaption className="flex items-center justify-between border-b border-ink-800 px-2.5 py-1 text-[11px] text-ink-500">
        <span>{label}</span>
        <button
          onClick={async () => {
            await navigator.clipboard.writeText(code);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          className="rounded px-1.5 hover:text-ink-300"
        >
          {copied ? tr("Copied") : tr("Copy")}
        </button>
      </figcaption>
      {html ? (
        // Monaco's colorize escapes the code; the output is spans of escaped text.
        <pre className="max-h-72 overflow-auto p-2.5 font-mono text-xs leading-relaxed" dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <pre className="max-h-72 overflow-auto p-2.5 font-mono text-xs leading-relaxed text-ink-300">{code}</pre>
      )}
    </figure>
  );
}

// What the file picker offers (the server checks the bytes either way).
const ACCEPT = 'image/png,image/jpeg,image/gif,image/webp,application/pdf,application/zip,.zip,.txt,.md,.csv,.json,.py,.js,.mjs,.ts,.tsx,.jsx,.java,.c,.h,.cpp,.cs,.go,.rs,.rb,.php,.kt,.swift,.sql,.sh,.yml,.yaml,.toml,.log';

function Composer({ defaultLanguage, send, upload, onType }: { defaultLanguage: CodeLanguage; send: ChatState['send']; upload: ChatState['upload']; onType: () => void }) {
  const tr = useT();
  const [body, setBody] = useState('');
  const [codeMode, setCodeMode] = useState(false);
  const [language, setLanguage] = useState<CodeLanguage>(defaultLanguage);
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const pickerRef = useRef<HTMLInputElement>(null);

  const max = codeMode ? MAX_CODE : MAX_TEXT;
  const empty = body.trim().length === 0;

  function pick(f: File | null | undefined) {
    if (!f) return;
    if (f.size > MAX_CHAT_FILE) return setError('Files can be up to 5 MB.');
    if (!f.size) return setError('That file is empty.');
    setError(null);
    setCodeMode(false); // the text box becomes the caption
    setFile(f);
    inputRef.current?.focus();
  }

  async function submit() {
    if (busy || body.length > max || (empty && !file)) return;
    setBusy(true);
    setError(null);
    let err: string | null;
    if (file) {
      err = await upload(file, body);
    } else {
      const draft: ChatDraft = codeMode ? { kind: 'code', body, codeLanguage: language } : { kind: 'text', body };
      err = await send(draft);
    }
    setBusy(false);
    if (err) {
      setError(err); // keep the draft so nothing typed is lost
    } else {
      setBody('');
      setCodeMode(false);
      setFile(null);
    }
    inputRef.current?.focus();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    // Text: Enter sends, Shift+Enter is a new line. Code: Enter is a new line, Ctrl/Cmd+Enter sends.
    const sendNow = codeMode ? e.ctrlKey || e.metaKey : !e.shiftKey;
    if (sendNow) {
      e.preventDefault();
      void submit();
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDragging(false);
        pick(e.dataTransfer.files[0]);
      }}
      className={`flex flex-col gap-1.5 rounded-lg ${dragging ? 'outline-dashed outline-2 outline-offset-2 outline-mentor' : ''}`}
    >
      {file && (
        <div className="flex items-center gap-2 rounded-lg border border-ink-700 bg-ink-950 px-2.5 py-1.5 text-xs">
          <span aria-hidden>📎</span>
          <span className="min-w-0 flex-1 truncate text-ink-100">{file.name}</span>
          <span className="text-ink-500">{fileSize(file.size)}</span>
          <button type="button" onClick={() => setFile(null)} aria-label={tr("Remove {0}", file.name)} className="text-ink-300 hover:text-ink-100">
            ✕
          </button>
        </div>
      )}
      <input
        ref={pickerRef}
        type="file"
        accept={ACCEPT}
        className="hidden"
        onChange={(e) => {
          pick(e.target.files?.[0]);
          e.target.value = ''; // picking the same file again still fires
        }}
      />
      <textarea
        onPaste={(e) => {
          // A pasted screenshot or file is shared as a file; pasted text stays text.
          const f = e.clipboardData.files[0];
          if (f) {
            e.preventDefault();
            pick(f);
          }
        }}
        ref={inputRef}
        value={body}
        onChange={(e) => {
          setBody(e.target.value);
          setError(null);
          if (e.target.value) onType();
        }}
        onKeyDown={onKeyDown}
        rows={codeMode ? 6 : 2}
        placeholder={file ? tr("Add a caption (optional), then Enter to send") : codeMode ? tr("Paste or write code… (Ctrl+Enter to send)") : tr("Message… (Enter to send, Shift+Enter for a new line)")}
        aria-label={file ? tr("Caption") : codeMode ? tr("Code snippet") : tr("Message")}
        spellCheck={!codeMode}
        className={`w-full resize-none rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 text-sm outline-none focus:border-mentor ${codeMode ? 'font-mono text-xs' : ''}`}
      />
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => pickerRef.current?.click()}
          title={tr("Share a file: images, PDFs, text or code files, zips (up to 5 MB). You can also paste or drop one here.")}
          aria-label={tr("Attach a file")}
          className="rounded-lg border border-ink-700 px-2 py-1 text-[11px] text-ink-300 transition hover:border-ink-500"
        >{tr("📎 File")}</button>
        <button
          type="button"
          disabled={Boolean(file)}
          onClick={() => {
            setCodeMode((v) => !v);
            inputRef.current?.focus();
          }}
          aria-pressed={codeMode}
          title={tr("Send as a code snippet")}
          className={`rounded-lg border px-2 py-1 font-mono text-[11px] transition ${codeMode ? 'border-mentor text-mentor' : 'border-ink-700 text-ink-300 hover:border-ink-500'}`}
        >
          {'</>'}{' '}{tr("Code")}</button>
        {codeMode && (
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value as CodeLanguage)}
            aria-label={tr("Snippet language")}
            className="rounded-lg border border-ink-700 bg-ink-950 px-1.5 py-1 text-[11px]"
          >
            {CODE_LANGUAGES.map((l) => (
              <option key={l.value} value={l.value}>
                {tr(l.label)}
              </option>
            ))}
          </select>
        )}
        {body.length > max * 0.8 && (
          <span className={`text-[11px] tabular-nums ${body.length > max ? 'text-red-300' : 'text-ink-500'}`}>
            {body.length}/{max}
          </span>
        )}
        <button
          disabled={busy || (empty && !file) || body.length > max}
          className="ml-auto rounded-lg bg-mentor px-3 py-1 text-xs font-medium text-ink-950 transition hover:brightness-110 disabled:opacity-50"
        >
          {busy ? (file ? tr("Uploading…") : tr("Sending…")) : tr("Send")}
        </button>
      </div>
      {error && <p role="alert" className="text-[11px] text-red-300">{tr(error)}</p>}
    </form>
  );
}

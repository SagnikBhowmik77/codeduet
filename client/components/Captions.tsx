'use client';

import { useEffect, useRef, useState } from 'react';
import { transcriptApi, type Session, type TranscriptLine } from '@/lib/api';
import { CAPTION_LANGUAGES, useCaptions } from '@/lib/captions';
import { useT } from '@/lib/i18n';

// Live captions under the video (step 9E), and the transcript they leave behind.

const nameOf = (s: Session, id: string | null) => (id === s.mentor.id ? s.mentor.fullName : id && id === s.student?.id ? s.student.fullName : 'Someone');
const ROLE = (s: Session, id: string | null) => (id === s.mentor.id ? 'text-mentor' : 'text-student');
const time = (at: string) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

export function CaptionStrip({ session: s, meId, live }: { session: Session; meId: string | null; live: boolean }) {
  const tr = useT();
  const cc = useCaptions(s.id, meId, live);
  const [showTranscript, setShowTranscript] = useState(false);
  const speaking = Object.entries(cc.others);
  const listRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = listRef.current;
    if (el && showTranscript) el.scrollTop = el.scrollHeight;
  }, [cc.lines.length, showTranscript]);

  return (
    <section className="flex flex-col gap-1.5 rounded-xl border border-ink-800 bg-ink-900 px-3 py-2" aria-label={tr("Captions")}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-xs font-medium uppercase tracking-wider text-ink-500">{tr("Captions")}</h2>
        {cc.supported ? (
          <>
            <button
              onClick={cc.toggle}
              disabled={!live}
              aria-pressed={cc.on}
              title={
                cc.on
                  ? tr("Stop turning your speech into captions")
                  : tr("Turn your own speech into captions for the other person. Your browser sends the audio to its speech service (Chrome or Edge).")
              }
              className={`rounded-lg border px-2 py-0.5 text-xs transition disabled:opacity-50 ${cc.on ? 'border-mentor bg-mentor-soft text-mentor' : 'border-ink-700 hover:border-ink-500'}`}
            >
              {cc.on ? tr("● My captions on") : tr("CC My captions off")}
            </button>
            <select
              value={cc.lang}
              onChange={(e) => cc.setLang(e.target.value)}
              aria-label={tr("Language I speak")}
              className="rounded border border-ink-700 bg-ink-950 px-1 py-0.5 text-[11px] text-ink-300"
            >
              {CAPTION_LANGUAGES.map((l) => (
                <option key={l.id} value={l.id}>
                  {tr(l.label)}
                </option>
              ))}
            </select>
          </>
        ) : (
          <span className="text-[11px] text-ink-500" title={tr("The Web Speech API is in Chrome and Edge")}>{tr("Your browser cannot make captions (use Chrome or Edge); you still see the other person’s.")}</span>
        )}
        <button onClick={() => setShowTranscript((v) => !v)} aria-expanded={showTranscript} className="ml-auto text-[11px] text-ink-500 hover:text-ink-300">{tr("Transcript (")}{cc.lines.length}) {showTranscript ? '▴' : '▾'}
        </button>
      </div>
      {cc.error && (
        <p className="text-[11px] text-amber-300" role="alert">
          {tr(cc.error)}
        </p>
      )}
      {(speaking.length > 0 || cc.mine) && (
        <div className="flex flex-col gap-0.5" aria-live="polite">
          {speaking.map(([userId, line]) => (
            <p key={userId} className="text-sm leading-snug text-ink-100">
              <span className={`mr-1 text-xs font-medium ${ROLE(s, userId)}`}>{nameOf(s, userId)}:</span>
              <span className={line.final ? '' : 'text-ink-300'}>{line.text}</span>
            </p>
          ))}
          {cc.mine && <p className="text-xs italic text-ink-500">{tr("You:")}{' '}{cc.mine}</p>}
        </div>
      )}
      {showTranscript && (
        <ol ref={listRef} className="max-h-40 overflow-y-auto border-t border-ink-800 pt-1 text-xs">
          {cc.lines.length === 0 && <li className="text-ink-500">{tr("Nothing yet. Lines appear here as people with captions on speak.")}</li>}
          {cc.lines.map((l) => (
            <TranscriptRow key={l.id} session={s} line={l} />
          ))}
        </ol>
      )}
    </section>
  );
}

function TranscriptRow({ session: s, line: l }: { session: Session; line: TranscriptLine }) {
  return (
    <li className="py-0.5">
      <span className="mr-1 text-[10px] tabular-nums text-ink-500">{time(l.at)}</span>
      <span className={`mr-1 font-medium ${ROLE(s, l.speakerId)}`}>{nameOf(s, l.speakerId)}:</span>
      <span className="text-ink-300">{l.text}</span>
    </li>
  );
}

// After the session: everything that was said with captions on.
export function Transcript({ session: s }: { session: Session }) {
  const tr = useT();
  const [lines, setLines] = useState<TranscriptLine[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    transcriptApi
      .get(s.id)
      .then((r) => setLines(r.items))
      .catch((e: Error) => setError(e.message));
  }, [s.id]);
  if (error) return <p role="alert" className="text-sm text-red-300">{tr(error)}</p>;
  if (!lines) return <p className="text-sm text-ink-500">{tr("Loading the transcript…")}</p>;
  if (!lines.length) {
    return <p className="text-sm text-ink-300">{tr("No transcript: nobody had captions on during this session.")}</p>;
  }
  const asText = lines.map((l) => `[${time(l.at)}] ${nameOf(s, l.speakerId)}: ${l.text}`).join('\n');
  return (
    <div className="flex flex-col gap-3">
      <ol className="flex flex-col text-sm">
        {lines.map((l) => (
          <TranscriptRow key={l.id} session={s} line={l} />
        ))}
      </ol>
      <div className="flex items-center gap-2 border-t border-ink-800 pt-3">
        <button
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(asText);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            } catch {
              setError('Could not copy to the clipboard.');
            }
          }}
          className="rounded-lg border border-ink-700 px-3 py-1.5 text-xs text-ink-100 hover:border-ink-500"
        >
          {copied ? tr("Copied") : tr("Copy as text")}
        </button>
        <p className="ml-auto text-[11px] text-ink-500">{tr("From live captions (speech recognition in each person’s browser); may contain mistakes.")}</p>
      </div>
    </div>
  );
}

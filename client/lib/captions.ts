'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { transcriptApi, type TranscriptLine } from './api';
import { getSocket, useSocketEvent } from './socket';

// Live captions (step 9E). Each person's own browser turns their own speech into text with the Web
// Speech API (Chrome and Edge; free, but the audio goes to the browser maker's speech service),
// only while they have captions on. Words in progress go to the other person; finished lines are
// kept by the server as the session transcript.

// The parts of the Web Speech API used here (not in TypeScript's DOM types everywhere).
type Alternative = { transcript: string };
type Result = { isFinal: boolean; length: number; [i: number]: Alternative };
type ResultEvent = { resultIndex: number; results: { length: number; [i: number]: Result } };
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: ResultEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const CAPTION_LANGUAGES = [
  { id: 'en-IN', label: 'English (India)' },
  { id: 'en-US', label: 'English (US)' },
  { id: 'en-GB', label: 'English (UK)' },
  { id: 'hi-IN', label: 'हिन्दी (Hindi)' },
] as const;

const INTERIM_MS = 250; // send words in progress at most this often
const FINAL_GAP_MS = 350; // the server takes one finished line per 300 ms
const SHOW_MS = 6000; // a line stays on screen this long after the person stops talking
const MAX_LINE = 480;
const LANG_KEY = 'codeduet.captions.lang';

const ERRORS: Record<string, string> = {
  'not-allowed': 'The browser was not allowed to use the microphone for captions.',
  'service-not-allowed': 'This browser does not allow speech recognition here.',
  'audio-capture': 'No microphone was found.',
  network: 'The speech service could not be reached.',
  'language-not-supported': 'That language is not supported for captions in this browser.',
};

// Long speech is split at spaces so each line fits.
function chunks(text: string) {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > MAX_LINE) {
    const cut = rest.lastIndexOf(' ', MAX_LINE);
    const at = cut > MAX_LINE / 2 ? cut : MAX_LINE;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}

export type Speaking = { text: string; final: boolean; at: number };

export function useCaptions(sessionId: string, meId: string | null, live: boolean) {
  const [supported, setSupported] = useState(false);
  const [on, setOn] = useState(false);
  const [lang, setLangState] = useState<string>('en-IN');
  const [error, setError] = useState<string | null>(null);
  const [mine, setMine] = useState('');
  const [others, setOthers] = useState<Record<string, Speaking>>({});
  const [lines, setLines] = useState<TranscriptLine[]>([]);
  const rec = useRef<Recognition | null>(null);
  const wanted = useRef(false);
  const lastInterim = useRef(0);
  const queue = useRef<string[]>([]);
  const sending = useRef(false);
  const quickEnds = useRef(0);

  useEffect(() => {
    setSupported(Boolean(recognitionCtor()));
    const saved = window.localStorage.getItem(LANG_KEY);
    if (saved && CAPTION_LANGUAGES.some((l) => l.id === saved)) setLangState(saved);
  }, []);

  // The transcript so far (after a refresh, or for someone who joins later).
  useEffect(() => {
    let alive = true;
    transcriptApi
      .get(sessionId)
      .then((r) => alive && setLines(r.items))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [sessionId]);

  useSocketEvent<{ sessionId: string; userId: string; text: string; final: boolean; line?: TranscriptLine | null }>('caption:line', (m) => {
    if (m.sessionId !== sessionId) return;
    if (m.final && m.line) setLines((all) => (all.some((l) => l.id === m.line!.id) ? all : [...all, m.line!]));
    if (m.userId !== meId) setOthers((o) => ({ ...o, [m.userId]: { text: m.text, final: m.final, at: Date.now() } }));
  });
  // Lines fade out once the person has been quiet for a while.
  useEffect(() => {
    const t = setInterval(() => {
      setOthers((o) => {
        const now = Date.now();
        const kept = Object.fromEntries(Object.entries(o).filter(([, v]) => now - v.at < SHOW_MS));
        return Object.keys(kept).length === Object.keys(o).length ? o : kept;
      });
    }, 1000);
    return () => clearInterval(t);
  }, []);

  const pump = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    while (queue.current.length) {
      const text = queue.current.shift()!;
      getSocket().emit('caption:line', { sessionId, text, final: true });
      await new Promise((r) => setTimeout(r, FINAL_GAP_MS));
    }
    sending.current = false;
  }, [sessionId]);

  const stop = useCallback(() => {
    wanted.current = false;
    const r = rec.current;
    rec.current = null;
    if (r) {
      r.onend = null;
      r.onresult = null;
      r.onerror = null;
      try {
        r.abort();
      } catch {}
    }
    setOn(false);
    setMine('');
  }, []);

  const start = useCallback(
    (language: string) => {
      const Ctor = recognitionCtor();
      if (!Ctor) return;
      stop();
      wanted.current = true;
      setError(null);
      quickEnds.current = 0;
      const begin = () => {
        if (!wanted.current) return;
        const r = new Ctor();
        r.lang = language;
        r.continuous = true;
        r.interimResults = true;
        const startedAt = Date.now();
        r.onresult = (e) => {
          let interim = '';
          for (let i = e.resultIndex; i < e.results.length; i++) {
            const res = e.results[i];
            const said = res[0]?.transcript ?? '';
            if (res.isFinal) {
              queue.current.push(...chunks(said));
              void pump();
            } else interim += said;
          }
          interim = interim.trim();
          setMine(interim);
          const t = Date.now();
          if (interim && t - lastInterim.current >= INTERIM_MS) {
            lastInterim.current = t;
            getSocket().emit('caption:line', { sessionId, text: interim.slice(-MAX_LINE), final: false });
          }
        };
        r.onerror = (e) => {
          if (e.error === 'no-speech' || e.error === 'aborted') return;
          setError(ERRORS[e.error] ?? `Captions stopped (${e.error}).`);
          if (e.error === 'not-allowed' || e.error === 'service-not-allowed' || e.error === 'audio-capture' || e.error === 'language-not-supported') {
            wanted.current = false;
          }
        };
        // The browser stops listening after a pause; start again while captions are on.
        r.onend = () => {
          setMine('');
          if (!wanted.current) {
            setOn(false);
            return;
          }
          quickEnds.current = Date.now() - startedAt < 1500 ? quickEnds.current + 1 : 0;
          if (quickEnds.current >= 5) {
            wanted.current = false;
            setOn(false);
            setError('Captions keep stopping. Check the microphone and try again.');
            return;
          }
          setTimeout(begin, 250);
        };
        rec.current = r;
        try {
          r.start();
          setOn(true);
        } catch {
          setError('Captions could not start.');
          wanted.current = false;
        }
      };
      begin();
    },
    [pump, sessionId, stop],
  );

  // Captions end with the session (and when the room closes).
  useEffect(() => {
    if (!live) stop();
  }, [live, stop]);
  useEffect(() => stop, [stop]);

  return {
    supported,
    on,
    lang,
    error,
    mine,
    others,
    lines,
    toggle: () => (on ? stop() : start(lang)),
    setLang: (l: string) => {
      setLangState(l);
      window.localStorage.setItem(LANG_KEY, l);
      if (on) start(l);
    },
  };
}
export type Captions = ReturnType<typeof useCaptions>;

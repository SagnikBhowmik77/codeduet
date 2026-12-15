'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { aiApi, type AiNoteKind, type AiState, type ApiError } from './api';
import { useSocketEvent } from './socket';

// The browser half of AI help in the room (step 9E; see server/src/assist.ts). The answers are
// shared: whoever asks, both people see the new answer (ai:changed).

export const HINT_LEVELS = [
  { level: 1, label: 'A nudge', title: 'Where to look, or a question to think about' },
  { level: 2, label: 'The idea', title: 'Which approach or data structure fits' },
  { level: 3, label: 'An outline', title: 'The steps in plain words, still without the code' },
] as const;

const ERRORS: Record<string, string> = {
  session_not_found: 'You are not part of this session.',
  not_started: 'AI help opens once the session has started.',
  not_live: 'Hints are for the live session.',
  hints_off: 'Your mentor has hints turned off.',
  ai_not_configured: 'AI help is not set up on this server yet.',
  assist_not_configured: 'AI help is not set up on this server yet.',
  ai_busy: 'Your last question is still being answered.',
  too_fast: 'Wait a few seconds between questions.',
  ai_limit: 'This session has used all of its AI answers.',
  no_code: 'There is no code to look at yet.',
  ai_rate_limited: 'The AI is busy (free tier limit). Try again in a minute.',
  ai_unavailable: 'The AI service is not answering right now. Try again in a little while.',
  ai_model_unavailable: 'The AI model is not available right now. Try again later.',
  ai_timeout: 'The AI took too long to answer. Try again.',
  ai_blocked: 'The AI declined to answer that.',
  ai_bad_answer: 'The AI answer could not be used. Try again.',
  ai_key_invalid: 'The server’s AI key is not working. Ask whoever runs this app to check it.',
  invalid: 'That is too much code for one question (up to 20,000 characters).',
};
export const aiErrorText = (e: unknown) => {
  const err = e as ApiError;
  return ERRORS[err?.code] ?? err?.message ?? 'Something went wrong.';
};

export function useAi(sessionId: string) {
  const [state, setState] = useState<AiState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [asking, setAsking] = useState<AiNoteKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const refresh = useCallback(
    () =>
      aiApi
        .get(sessionId)
        .then((s) => {
          if (!alive.current) return;
          setState(s);
          setLoadError(null);
        })
        .catch((e) => alive.current && setLoadError(aiErrorText(e))),
    [sessionId],
  );
  useEffect(() => {
    void refresh();
  }, [refresh]);

  useSocketEvent<{ sessionId: string; items: AiState['items'] }>('ai:changed', (m) => {
    if (m.sessionId === sessionId) setState((s) => (s ? { ...s, items: m.items, used: m.items.length } : s));
  });
  // The mentor turned hints on or off: what this person may ask changes.
  useSocketEvent<{ sessionId: string; state: { hints?: boolean } }>('room:state', (m) => {
    if (m.sessionId === sessionId && state && m.state.hints !== undefined && m.state.hints !== state.hints) void refresh();
  });

  const ask = useCallback(async (kind: AiNoteKind, call: () => Promise<AiState>) => {
    setAsking(kind);
    setError(null);
    try {
      const s = await call();
      if (alive.current) setState(s);
      return true;
    } catch (e) {
      if (alive.current) setError(aiErrorText(e));
      return false;
    } finally {
      if (alive.current) setAsking(null);
    }
  }, []);

  return {
    state,
    loadError,
    asking,
    error,
    clearError: () => setError(null),
    hint: (level: number, question: string) => ask('hint', () => aiApi.hint(sessionId, level, question)),
    explain: (code: string, fileName: string, question = '') => ask('explain', () => aiApi.explain(sessionId, code, fileName, question)),
    complexity: (code: string, fileName: string) => ask('complexity', () => aiApi.complexity(sessionId, code, fileName)),
  };
}
export type AiHelp = ReturnType<typeof useAi>;

'use client';

import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { API_URL } from './api';
import { createClient } from './supabase/client';

// One socket per tab, shared by every component. It signs in with the current Supabase token,
// fetched fresh on every (re)connect so an expired token is never reused.
let shared: Socket | null = null;

export function getSocket(): Socket {
  if (shared) return shared;
  const socket = io(API_URL, {
    transports: ['websocket'],
    auth: (cb) => {
      createClient()
        .auth.getSession()
        .then(({ data }) => cb({ token: data.session?.access_token ?? '' }));
    },
  });
  // A refusal from the server's sign-in check stops automatic reconnection; try again later
  // (the token may have been refreshed meanwhile).
  socket.on('connect_error', () => {
    if (!socket.active) setTimeout(() => socket.connect(), 3000);
  });
  // Step 9K: the server times this round trip for its health dashboard.
  socket.on('health:ping', (_payload: unknown, ack?: (r: unknown) => void) => ack?.({}));
  shared = socket;
  return socket;
}

export function closeSocket() {
  shared?.disconnect();
  shared = null;
}

// Subscribes to a socket event for the component's lifetime (always calling the latest handler).
export function useSocketEvent<T>(event: string, handler: (payload: T) => void) {
  const ref = useRef(handler);
  useEffect(() => {
    ref.current = handler;
  });
  useEffect(() => {
    const socket = getSocket();
    const on = (payload: T) => ref.current(payload);
    socket.on(event, on);
    return () => {
      socket.off(event, on);
    };
  }, [event]);
}

export type RoomState = { connected: boolean; online: string[]; error: string | null };

// Keeps this tab inside a session's room: enters on connect and again after every reconnect
// (rooms are lost when a connection drops), and tracks who else is there.
export function useSessionRoom(sessionId: string | null): RoomState {
  const [state, setState] = useState<RoomState>({ connected: false, online: [], error: null });

  useEffect(() => {
    if (!sessionId) return;
    const socket = getSocket();
    const enter = () => {
      socket.emit('session:enter', { sessionId }, (reply: { ok?: boolean; error?: string }) => {
        setState((s) => ({ ...s, connected: Boolean(reply?.ok), error: reply?.error ?? null }));
      });
    };
    const onPresence = (p: { sessionId: string; online: string[] }) => {
      if (p.sessionId === sessionId) setState((s) => ({ ...s, online: p.online }));
    };
    const onDisconnect = () => setState((s) => ({ ...s, connected: false }));

    socket.on('connect', enter);
    socket.on('disconnect', onDisconnect);
    socket.on('session:presence', onPresence);
    if (socket.connected) enter();

    return () => {
      socket.emit('session:leave', { sessionId });
      socket.off('connect', enter);
      socket.off('disconnect', onDisconnect);
      socket.off('session:presence', onPresence);
    };
  }, [sessionId]);

  return state;
}

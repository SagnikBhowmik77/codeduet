'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { accountApi, API_URL, sessionsApi, type ApiError, type Session } from '@/lib/api';
import { iceServers, mediaError, preferredDevices, savePreferredDevices, type DeviceChoice } from '@/lib/call';
import { useWaitingRoom } from '@/lib/classroom';
import { getSocket } from '@/lib/socket';
import { createClient } from '@/lib/supabase/client';
import { formatWhen } from '@/lib/format';
import { FormError } from './AuthShell';
import { GoalsBar } from './RoomTools';
import { useT } from '@/lib/i18n';

// Step 9B: what happens before the session. The lobby (device and network check), the mentor's
// waiting room, and the "save your account" banner for guests.

// ── Lobby ──

type Check = { state: 'idle' | 'running' | 'ok' | 'warn' | 'fail'; text: string };
const IDLE: Check = { state: 'idle', text: 'Not checked yet' };

// Remembers per tab that this person went through the lobby, so a reload goes straight back in.
const lobbyKey = (id: string) => `codeduet:lobby:${id}`;
export function passedLobby(id: string) {
  try {
    return sessionStorage.getItem(lobbyKey(id)) === '1';
  } catch {
    return false;
  }
}

export function Lobby({ session: s, onEnter }: { session: Session; onEnter: () => void }) {
  const tr = useT();
  const video = useRef<HTMLVideoElement>(null);
  const meter = useRef<HTMLDivElement>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [choice, setChoice] = useState<DeviceChoice>({});
  const [camCheck, setCamCheck] = useState<Check>(IDLE);
  const [micCheck, setMicCheck] = useState<Check>(IDLE);
  const [api, setApi] = useState<Check>(IDLE);
  const [realtime, setRealtime] = useState<Check>(IDLE);
  const [p2p, setP2p] = useState<Check>(IDLE);

  useEffect(() => {
    setChoice(preferredDevices());
  }, []);

  // Opens the chosen camera and microphone for the preview (and to list the devices by name,
  // which browsers only reveal once access is allowed).
  const open = useCallback(async (c: DeviceChoice) => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setCamCheck({ state: 'fail', text: 'This browser cannot use a camera here (the page must be on https or localhost).' });
      setMicCheck({ state: 'fail', text: 'No microphone access on this page.' });
      return;
    }
    setCamCheck({ state: 'running', text: 'Opening the camera…' });
    setMicCheck({ state: 'running', text: 'Opening the microphone…' });
    const tracks: MediaStreamTrack[] = [];
    try {
      const v = await navigator.mediaDevices.getUserMedia({ video: c.cam ? { deviceId: { exact: c.cam } } : true });
      tracks.push(...v.getVideoTracks());
      setCamCheck({ state: 'ok', text: v.getVideoTracks()[0]?.label || 'Camera works' });
    } catch (err) {
      setCamCheck({ state: 'fail', text: mediaError(err, 'Camera') });
    }
    try {
      const a = await navigator.mediaDevices.getUserMedia({ audio: c.mic ? { deviceId: { exact: c.mic } } : true });
      tracks.push(...a.getAudioTracks());
      setMicCheck({ state: 'ok', text: `${a.getAudioTracks()[0]?.label || 'Microphone works'}: say something and watch the bar` });
    } catch (err) {
      setMicCheck({ state: 'fail', text: mediaError(err, 'Microphone') });
    }
    setStream((old) => {
      old?.getTracks().forEach((t) => t.stop());
      return tracks.length ? new MediaStream(tracks) : null;
    });
    setDevices(await navigator.mediaDevices.enumerateDevices().catch(() => []));
  }, []);

  useEffect(() => {
    void open(preferredDevices());
  }, [open]);

  // Stop the preview when leaving the lobby (the call opens its own tracks).
  useEffect(() => {
    return () => {
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [stream]);

  useEffect(() => {
    if (video.current) video.current.srcObject = stream;
  }, [stream]);

  // The microphone level, drawn straight onto the bar (no re-render per frame).
  useEffect(() => {
    const track = stream?.getAudioTracks()[0];
    if (!track) return;
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    ctx.createMediaStreamSource(new MediaStream([track])).connect(analyser);
    const data = new Uint8Array(analyser.fftSize);
    let frame = 0;
    const draw = () => {
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (const v of data) sum += ((v - 128) / 128) ** 2;
      const level = Math.min(1, Math.sqrt(sum / data.length) * 4);
      if (meter.current) meter.current.style.width = `${Math.round(level * 100)}%`;
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => {
      cancelAnimationFrame(frame);
      void ctx.close();
    };
  }, [stream]);

  // Network: how fast the API answers, whether the live connection is up, and whether this network
  // lets a video call through (a STUN answer means peer-to-peer can work; TURN relays when it cannot).
  const checkNetwork = useCallback(async () => {
    setApi({ state: 'running', text: 'Measuring…' });
    setRealtime({ state: 'running', text: 'Checking…' });
    setP2p({ state: 'running', text: 'Asking the STUN server…' });

    const times: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const t = performance.now();
      try {
        await fetch(`${API_URL}/api/health`, { cache: 'no-store' });
        times.push(performance.now() - t);
      } catch {
        // counted as a failure below
      }
    }
    if (!times.length) setApi({ state: 'fail', text: 'The CodeDuet server did not answer' });
    else {
      const ms = Math.round(times.sort((a, b) => a - b)[Math.floor(times.length / 2)]);
      setApi({ state: ms < 300 ? 'ok' : 'warn', text: `${ms} ms round trip${times.length < 5 ? ` (${5 - times.length} of 5 failed)` : ''}${ms >= 300 ? ': expect some lag' : ''}` });
    }

    const socket = getSocket();
    setRealtime(socket.connected ? { state: 'ok', text: 'Connected for live editing and chat' } : { state: 'fail', text: 'Not connected yet; live editing will wait for it' });

    try {
      const pc = new RTCPeerConnection({ iceServers: await iceServers() });
      pc.createDataChannel('check');
      const kinds = new Set<string>();
      const done = new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 5000);
        pc.onicecandidate = (e) => {
          if (!e.candidate) {
            clearTimeout(timer);
            resolve();
          } else if (e.candidate.type) kinds.add(e.candidate.type);
        };
      });
      await pc.setLocalDescription(await pc.createOffer());
      await done;
      pc.close();
      if (kinds.has('relay')) setP2p({ state: 'ok', text: 'Video can connect, with a relay (TURN) if needed' });
      else if (kinds.has('srflx')) setP2p({ state: 'ok', text: 'Video can connect peer-to-peer (STUN answered)' });
      else setP2p({ state: 'warn', text: 'STUN did not answer: a strict network may block the video call' });
    } catch {
      setP2p({ state: 'fail', text: 'This browser could not test video connections' });
    }
  }, []);

  useEffect(() => {
    void checkNetwork();
  }, [checkNetwork]);

  function pick(kind: 'mic' | 'cam', deviceId: string) {
    const next = { ...choice, [kind]: deviceId || undefined };
    setChoice(next);
    void open(next);
  }

  function enter() {
    savePreferredDevices(choice);
    try {
      sessionStorage.setItem(lobbyKey(s.id), '1');
    } catch {
      // the lobby shows again after a reload; harmless
    }
    stream?.getTracks().forEach((t) => t.stop());
    onEnter();
  }

  const cams = devices.filter((d) => d.kind === 'videoinput' && d.deviceId);
  const mics = devices.filter((d) => d.kind === 'audioinput' && d.deviceId);
  const field = 'min-w-0 rounded-md border border-ink-800 bg-ink-950 px-2 py-1 text-xs text-ink-100';
  const partner = s.myRole === 'mentor' ? (s.student?.fullName ?? 'your student') : s.mentor.fullName;

  return (
    <div className="flex flex-col gap-3">
      <section className="grid gap-4 rounded-xl border border-ink-800 bg-ink-900 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]" aria-label={tr("Lobby")}>
        <div className="flex flex-col gap-3">
          <div>
            <h2 className="text-lg font-semibold">{tr("Before you go in")}</h2>
            <p className="text-sm text-ink-300">
              {s.status === 'live'
                ? tr("{0} may already be in the room.", partner)
                : s.myRole === 'mentor'
                  ? tr("Scheduled for {0}. Check your setup, then start when you are ready.", formatWhen(s.scheduledAt))
                  : tr("Scheduled for {0}. {1} starts the session.", formatWhen(s.scheduledAt), s.mentor.fullName)}
            </p>
          </div>
          <div className="relative aspect-video overflow-hidden rounded-lg bg-ink-950">
            <video ref={video} autoPlay playsInline muted className="h-full w-full -scale-x-100 object-cover" aria-label={tr("Your camera preview")} />
            {!stream?.getVideoTracks().length && (
              <p className="absolute inset-0 grid place-items-center p-4 text-center text-xs text-ink-500">{tr("No camera preview")}</p>
            )}
          </div>
          <div className="flex items-center gap-2" role="group" aria-label={tr("Microphone level")}>
            <span className="text-xs text-ink-500">{tr("Mic")}</span>
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-ink-950">
              <div ref={meter} className="h-full w-0 rounded-full bg-student transition-[width] duration-75" />
            </div>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs text-ink-300">{tr("Camera")}<select className={field} value={choice.cam ?? ''} onChange={(e) => pick('cam', e.target.value)}>
                <option value="">{tr("Default camera")}</option>
                {cams.map((d, i) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || tr("Camera {0}", i + 1)}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-ink-300">{tr("Microphone")}<select className={field} value={choice.mic ?? ''} onChange={(e) => pick('mic', e.target.value)}>
                <option value="">{tr("Default microphone")}</option>
                {mics.map((d, i) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || tr("Microphone {0}", i + 1)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
        <div className="flex flex-col gap-3">
          <ul className="flex flex-col gap-2 text-sm" aria-label={tr("Checks")}>
            <CheckRow label={tr("Camera")} check={camCheck} />
            <CheckRow label={tr("Microphone")} check={micCheck} />
            <CheckRow label={tr("Server")} check={api} />
            <CheckRow label={tr("Live connection")} check={realtime} />
            <CheckRow label={tr("Video network")} check={p2p} />
          </ul>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => void checkNetwork()} className="rounded-lg border border-ink-700 px-3 py-1.5 text-xs hover:border-ink-500">{tr("Check the network again")}</button>
            <button onClick={() => void open(choice)} className="rounded-lg border border-ink-700 px-3 py-1.5 text-xs hover:border-ink-500">{tr("Try the camera and mic again")}</button>
          </div>
          <p className="text-xs text-ink-500">{tr("Nothing here is required: you can go in with a blocked camera and fix it later. Your choice of camera and microphone is remembered on this computer.")}</p>
          <button onClick={enter} className="mt-auto rounded-lg bg-student px-4 py-2.5 text-sm font-medium text-ink-950 transition hover:brightness-110">
            {s.status === 'live' ? tr("Go into the room") : tr("Go into the room and wait")}
          </button>
        </div>
      </section>
      <GoalsBar session={s} />
    </div>
  );
}

function CheckRow({ label, check }: { label: string; check: Check }) {
  const tr = useT();
  const mark = { idle: '·', running: '…', ok: '✓', warn: '!', fail: '✕' }[check.state];
  const color = { idle: 'text-ink-500', running: 'text-ink-300', ok: 'text-student', warn: 'text-amber-300', fail: 'text-red-300' }[check.state];
  return (
    <li className="flex items-start gap-2 rounded-lg bg-ink-950/60 px-3 py-2">
      <span className={`w-4 shrink-0 text-center font-semibold ${color}`} aria-hidden>
        {mark}
      </span>
      <span className="min-w-0">
        <span className="block text-xs text-ink-500">{label}</span>
        <span className={`block break-words text-xs ${check.state === 'fail' ? 'text-red-300' : 'text-ink-100'}`} data-check={check.state}>
          {tr(check.text)}
        </span>
      </span>
    </li>
  );
}

// ── Waiting room (mentor) ──

// Shown to the mentor until a student is in: who is knocking (let in or turn away), and how people
// get in (waiting room on or off, the session password).
export function WaitingRoomPanel({ session: s, onChanged }: { session: Session; onChanged: (s: Session) => void }) {
  const tr = useT();
  const room = useWaitingRoom(s.id, true);
  const [password, setPassword] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function access(input: { waitingRoom?: boolean; password?: string | null }) {
    setBusy(true);
    setError(null);
    try {
      onChanged(await sessionsApi.setAccess(s.id, input));
      setEditing(false);
      setPassword('');
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-2 rounded-xl border border-ink-800 bg-ink-900 px-3 py-2" aria-label={tr("Who gets in")}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        <span className="font-medium uppercase tracking-wider text-ink-500">{tr("Who gets in")}</span>
        <label className="flex items-center gap-1.5 text-ink-100">
          <input type="checkbox" checked={Boolean(s.waitingRoom)} disabled={busy} onChange={(e) => void access({ waitingRoom: e.target.checked })} className="accent-mentor" />{tr("Waiting room")}</label>
        {editing ? (
          <form
            className="flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (password.length >= 4) void access({ password });
            }}
          >
            <input
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              maxLength={64}
              placeholder={tr("New password (4+ characters)")}
              aria-label={tr("Session password")}
              autoComplete="off"
              className="w-52 rounded-md border border-ink-800 bg-ink-950 px-2 py-0.5 text-xs"
            />
            <button disabled={busy || password.length < 4} className="rounded-md border border-ink-700 px-2 py-0.5 hover:border-ink-500 disabled:opacity-50">{tr("Save")}</button>
            <button type="button" onClick={() => setEditing(false)} className="text-ink-500 hover:text-ink-100">{tr("Cancel")}</button>
          </form>
        ) : s.hasPassword ? (
          <span className="flex items-center gap-2 text-ink-100">{tr("🔒 Password set")}<button onClick={() => setEditing(true)} className="text-ink-500 underline hover:text-ink-100">{tr("Change")}</button>
            <button disabled={busy} onClick={() => void access({ password: null })} className="text-ink-500 underline hover:text-red-300">{tr("Remove")}</button>
          </span>
        ) : (
          <button onClick={() => setEditing(true)} className="text-ink-500 underline hover:text-ink-100">{tr("Add a password")}</button>
        )}
        {!s.waitingRoom && !room.waiting.length && <span className="text-ink-500">{tr("Anyone with the link")}{s.hasPassword ? tr(" and the password") : ''}{' '}{tr("joins straight away.")}</span>}
      </div>
      {room.waiting.length > 0 && (
        <ul className="flex flex-col gap-1.5" aria-label={tr("Waiting to join")}>
          {room.waiting.map((w) => (
            <li key={w.userId} className="flex flex-wrap items-center gap-2 rounded-lg border border-student/30 bg-student/10 px-3 py-1.5 text-sm">
              <span className="h-2 w-2 animate-pulse rounded-full bg-student" aria-hidden />
              <span className="font-medium">{w.fullName}</span>
              {w.isGuest && <GuestTag />}
              <span className="text-xs text-ink-500">{tr("is waiting to join")}</span>
              <span className="ml-auto flex gap-2">
                <button onClick={() => void room.decide(w.userId, 'admit')} className="rounded-md bg-student px-2.5 py-1 text-xs font-medium text-ink-950 hover:brightness-110">{tr("Let in")}</button>
                <button onClick={() => void room.decide(w.userId, 'deny')} className="rounded-md border border-ink-700 px-2.5 py-1 text-xs text-ink-300 hover:border-red-300/60 hover:text-red-300">{tr("Turn away")}</button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <FormError message={tr(error ?? room.error)} />
    </section>
  );
}

export function GuestTag() {
  const tr = useT();
  return (
    <span className="rounded-full border border-amber-300/40 px-1.5 py-px text-[10px] uppercase tracking-wider text-amber-200" title={tr("Joined with a name only, no account yet")}>{tr("Guest")}</span>
  );
}

// ── Guests ──

// A guest saves their account: an email and a password to sign in with next time. Same account,
// so their sessions (and this one's replay and recap) stay theirs.
export function GuestBanner({ onSaved }: { onSaved?: () => void }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await accountApi.saveGuest(email.trim(), password);
      // Sign in with the new details so this browser holds a normal (non-guest) sign-in from now on.
      await createClient().auth.signInWithPassword({ email: email.trim(), password });
      setSaved(true);
      setPassword('');
      // Let the "saved" note be read before the page refreshes (which removes this banner).
      setTimeout(() => onSaved?.(), 5000);
    } catch (err) {
      const e = err as ApiError;
      setError(e.details ? Object.values(e.details).flat().join(' ') || e.message : e.message);
    } finally {
      setBusy(false);
    }
  }

  if (saved) {
    return (
      <div role="status" className="rounded-xl border border-student/30 bg-student/10 px-4 py-2 text-sm text-student">{tr("Account saved. Next time, log in with")}{' '}{email.trim()}.
      </div>
    );
  }
  return (
    <section className="flex flex-col gap-2 rounded-xl border border-amber-300/30 bg-amber-300/5 px-4 py-2 text-sm" aria-label={tr("Save your account")}>
      <div className="flex flex-wrap items-center gap-2">
        <GuestTag />
        <span className="text-ink-100">{tr("You joined as a guest. Save your account to come back to your sessions later (logging out of a guest account loses it).")}</span>
        {!open && (
          <button onClick={() => setOpen(true)} className="rounded-md border border-amber-300/40 px-2.5 py-1 text-xs text-amber-100 hover:bg-amber-300/10">{tr("Save my account")}</button>
        )}
      </div>
      {open && (
        <form onSubmit={save} className="flex flex-wrap items-center gap-2">
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={tr("Email")}
            autoComplete="email"
            required
            aria-label={tr("Email")}
            className="min-w-0 flex-1 rounded-md border border-ink-800 bg-ink-950 px-2 py-1 text-xs"
          />
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={tr("Password (8+ characters)")}
            autoComplete="new-password"
            minLength={8}
            required
            aria-label={tr("New password")}
            className="min-w-0 flex-1 rounded-md border border-ink-800 bg-ink-950 px-2 py-1 text-xs"
          />
          <button disabled={busy || !email.trim() || password.length < 8} className="rounded-md bg-student px-3 py-1 text-xs font-medium text-ink-950 disabled:opacity-50">
            {busy ? tr("Saving…") : tr("Save")}
          </button>
          <button type="button" onClick={() => setOpen(false)} className="text-xs text-ink-500 hover:text-ink-100">{tr("Not now")}</button>
        </form>
      )}
      <FormError message={tr(error)} />
    </section>
  );
}

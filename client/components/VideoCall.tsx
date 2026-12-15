'use client';

import { useEffect, useRef, useState } from 'react';
import type { Session } from '@/lib/api';
import { canShareScreen, useCall, type CallState, type CallStatus } from '@/lib/call';
import { useT } from '@/lib/i18n';
import { Button, cn } from './ui/Button';
import { Avatar } from './ui/Data';

// True while the stream carries speech: the audio level, measured with the Web Audio API, is
// above a quiet threshold (held for a moment so the glow does not flicker between words).
function useSpeaking(stream: MediaStream | null, enabled = true) {
  const [speaking, setSpeaking] = useState(false);
  const tracks = stream?.getAudioTracks().length ?? 0;
  useEffect(() => {
    if (!stream || !tracks || !enabled || typeof AudioContext === 'undefined') {
      setSpeaking(false);
      return;
    }
    const ctx = new AudioContext();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const buf = new Uint8Array(analyser.fftSize);
    let lastLoud = 0;
    let on = false;
    const timer = setInterval(() => {
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) {
        const x = (v - 128) / 128;
        sum += x * x;
      }
      const now = Date.now();
      if (Math.sqrt(sum / buf.length) > 0.035) lastLoud = now;
      const next = now - lastLoud < 400;
      if (next !== on) {
        on = next;
        setSpeaking(next);
      }
    }, 120);
    void ctx.resume().catch(() => {});
    return () => {
      clearInterval(timer);
      source.disconnect();
      void ctx.close().catch(() => {});
    };
  }, [stream, tracks, enabled]);
  return speaking;
}

const STATUS_TEXT: Partial<Record<CallStatus, string>> = {
  joining: 'Joining…',
  connecting: 'Connecting…',
  reconnecting: 'Reconnecting…',
};

// The video panel of the room: the other person large, yourself small in the corner, and the
// controls (microphone, camera, screen share, leave). "Enlarge" shows it over the page, for
// reading a shared screen.
export function VideoCall({ session: s, meId }: { session: Session; meId: string | null }) {
  const tr = useT();
  const live = s.status === 'live';
  const { controller, state } = useCall(s.id, live);
  const [big, setBig] = useState(false);

  const peerName = state.peer ? nameOf(s, state.peer.userId) : otherName(s, meId);
  const peerSharing = Boolean(state.peer?.media.screen);
  const peerRole = state.peer ? (state.peer.userId === s.mentor.id ? 'mentor' : 'student') : meId === s.mentor.id ? 'student' : 'mentor';

  // Esc leaves the enlarged view.
  useEffect(() => {
    if (!big) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBig(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [big]);

  const inCall = !['idle', 'replaced', 'ended'].includes(state.status);
  const peerSpeaking = useSpeaking(inCall ? state.remote : null, state.status === 'connected' && Boolean(state.peer?.media.mic));
  const sectionRef = useRef<HTMLElement>(null);
  const [pipNote, setPipNote] = useState<string | null>(null);

  // Shortcuts and the room toolbar reach the call through a window event (see RoomTools.callAction).
  const latest = useRef({ controller, inCall });
  useEffect(() => {
    latest.current = { controller, inCall };
  });
  useEffect(() => {
    const say = (text: string) => {
      setPipNote(text);
      setTimeout(() => setPipNote((n) => (n === text ? null : n)), 3000);
    };
    const onAction = (e: Event) => {
      const action = (e as CustomEvent<string>).detail;
      const { controller: c, inCall: joined } = latest.current;
      if (action === 'pip') {
        // Picture-in-picture: the other person's video floats above every window.
        if (document.pictureInPictureElement) return void document.exitPictureInPicture().catch(() => {});
        const video = sectionRef.current?.querySelector('video');
        if (!joined || !video?.srcObject) return say('Join the call first; then the video can float.');
        if (!document.pictureInPictureEnabled) return say('This browser cannot float the video.');
        video.requestPictureInPicture().catch(() => say('The video could not float. Try again once it is playing.'));
        return;
      }
      if (!joined || !c) return say('Join the call first.');
      if (action === 'mic') void c.toggleMic();
      if (action === 'cam') void c.toggleCam();
    };
    window.addEventListener('codeduet:call', onAction);
    return () => window.removeEventListener('codeduet:call', onAction);
  }, []);

  return (
    <section
      ref={sectionRef}
      aria-label={tr("Video call")}
      className={
        big
          ? 'fixed inset-3 z-modal flex flex-col gap-2 rounded-2xl border border-line-strong bg-ink-950 p-3 shadow-float'
          : 'flex flex-col gap-2.5 rounded-2xl border border-line bg-ink-900/70 p-3'
      }
    >
      <div className="flex items-center gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-[0.12em] text-ink-500">{tr("Video")}</h2>
        {inCall && <StatusBadge state={state} peerName={peerName} />}
        {inCall && (
          <button
            onClick={() => setBig((v) => !v)}
            className="ml-auto h-7 rounded-lg px-2 text-xs text-ink-300 hover:bg-ink-800 hover:text-ink-100"
            title={big ? tr("Back to the room (Esc)") : tr("Show the video large")}
          >
            {big ? tr("Shrink") : tr("Enlarge")}
          </button>
        )}
      </div>

      {/* Always black behind video, so its text uses the dark theme's colours in every theme. */}
      <div
        data-theme="dark"
        className={cn(
          'relative overflow-hidden rounded-xl bg-[radial-gradient(circle_at_50%_40%,#1c1b26,#07070a)] ring-1 ring-white/5 transition-shadow duration-base',
          big ? 'min-h-0 flex-1' : 'aspect-video',
          peerSpeaking && 'shadow-[0_0_0_2px_rgb(var(--success)/0.85),0_0_24px_rgb(var(--success)/0.25)]',
        )}
      >
        {!live ? (
          <Placeholder text={s.status === 'scheduled' ? 'The call opens when the session starts.' : 'The call has ended.'} />
        ) : !inCall ? (
          <JoinPrompt state={state} peerName={peerName} onJoin={() => void controller?.join()} disabled={!controller} />
        ) : (
          <>
            <RemoteView state={state} peerName={peerName} peerRole={peerRole} speaking={peerSpeaking} />
            <LocalView state={state} />
          </>
        )}
      </div>

      {peerSharing && !big && inCall && (
        <button onClick={() => setBig(true)} className="rounded-lg border border-accent/30 bg-accent/10 px-2.5 py-1.5 text-left text-xs text-accent hover:bg-accent/15">
          {peerName}{' '}{tr("is sharing their screen · Enlarge to read it")}</button>
      )}

      {inCall && controller && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Toggle on={state.media.mic} onClick={() => void controller.toggleMic()} label={state.media.mic ? tr("Mute") : tr("Unmute")} icon={state.media.mic ? <MicIcon /> : <MicOffIcon />} />
          <Toggle on={state.media.cam} onClick={() => void controller.toggleCam()} label={state.media.cam ? tr("Camera off") : tr("Camera on")} icon={state.media.cam ? <CamIcon /> : <CamOffIcon />} />
          {canShareScreen() && (
            <Toggle
              on={state.media.screen}
              accent
              onClick={() => void controller.toggleScreen()}
              label={state.media.screen ? tr("Stop sharing") : tr("Share screen")}
              icon={<ScreenIcon />}
            />
          )}
          <QualityControl state={state} onVoiceOnly={() => void controller.toggleVoiceOnly()} onAuto={(on) => controller.setAutoFallback(on)} />
          <button
            onClick={() => {
              controller.leave();
              setBig(false);
            }}
            className="ml-auto h-8 rounded-lg border border-red-400/40 bg-red-400/10 px-3 text-xs font-medium text-red-300 hover:bg-red-400/20"
          >{tr("Leave call")}</button>
        </div>
      )}
      {inCall && state.voiceOnly === 'auto' && (
        <p role="status" className="text-[11px] text-amber-300">{tr("Your connection is weak, so your video is paused and your voice stays on. Video comes back by itself when the connection recovers.")}</p>
      )}
      {state.notice && <p className="text-[11px] text-amber-300">{tr(state.notice)}</p>}
      {pipNote && <p className="text-[11px] text-amber-300">{tr(pipNote)}</p>}
    </section>
  );
}

function nameOf(s: Session, userId: string) {
  if (userId === s.mentor.id) return s.mentor.fullName;
  if (userId === s.student?.id) return s.student.fullName;
  return 'The other person';
}

function otherName(s: Session, meId: string | null) {
  if (meId === s.mentor.id) return s.student?.fullName ?? 'your student';
  return s.mentor.fullName;
}

function StatusBadge({ state, peerName }: { state: CallState; peerName: string }) {
  const tr = useT();
  if (state.status === 'connected') return <span className="rounded-full bg-student-soft px-2 py-0.5 text-[11px] text-student">{tr("Connected")}</span>;
  if (state.status === 'waiting') return <span className="text-[11px] text-ink-500">{tr("Waiting for")}{' '}{peerName}…</span>;
  const text = STATUS_TEXT[state.status];
  return text ? <span className="rounded-full bg-amber-400/15 px-2 py-0.5 text-[11px] text-amber-300">{text}</span> : null;
}

function Placeholder({ text }: { text: string }) {
  return <div className="grid h-full place-items-center p-4 text-center text-xs text-ink-500">{text}</div>;
}

function JoinPrompt({ state, peerName, onJoin, disabled }: { state: CallState; peerName: string; onJoin: () => void; disabled: boolean }) {
  const tr = useT();
  const message =
    state.status === 'replaced'
      ? 'You joined the call in another tab.'
      : state.status === 'ended'
        ? 'The call has ended.'
        : 'Talk face to face with {0}. Your browser will ask for the camera and microphone.';
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-4 text-center">
      <p className="max-w-[17rem] text-xs leading-relaxed text-ink-300">{tr(message, peerName)}</p>
      {state.status !== 'ended' && (
        <Button type="button" size="sm" onClick={onJoin} disabled={disabled}>
          {state.status === 'replaced' ? tr("Use the call here") : tr("Join video call")}
        </Button>
      )}
      {state.error && <p role="alert" className="text-[11px] text-red-300">{tr(state.error)}</p>}
    </div>
  );
}

// The other person. Their audio plays through this element too.
function RemoteView({ state, peerName, peerRole, speaking }: { state: CallState; peerName: string; peerRole: 'mentor' | 'student'; speaking: boolean }) {
  const tr = useT();
  const ref = useRef<HTMLVideoElement>(null);
  const [blocked, setBlocked] = useState(false);
  const peer = state.peer;
  const showsVideo = Boolean(peer && (peer.media.cam || peer.media.screen) && !peer.media.voiceOnly);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = state.remote;
    if (state.remote) {
      // Browsers block sound until the page has been clicked; offer a button if so.
      el.play()
        .then(() => setBlocked(false))
        .catch((err: DOMException) => {
          if (err.name === 'NotAllowedError') setBlocked(true);
        });
    }
  }, [state.remote]);

  return (
    <div className="absolute inset-0">
      <video
        ref={ref}
        autoPlay
        playsInline
        aria-label={tr("{0}'s video", peerName)}
        className={`h-full w-full ${peer?.media.screen ? 'object-contain' : 'object-cover'} ${showsVideo && state.status === 'connected' ? '' : 'invisible'}`}
      />
      {(!showsVideo || state.status !== 'connected') && (
        <div className="absolute inset-0 grid place-items-center">
          <div className="flex flex-col items-center gap-2 text-center">
            <Avatar name={peerName} size={64} role={peerRole} speaking={speaking} />
            <span className="max-w-[18rem] text-xs text-ink-300">
              {!peer
                ? tr("Waiting for {0} to join the call", peerName)
                : state.status !== 'connected'
                  ? (tr(STATUS_TEXT[state.status] ?? ''))
                  : peer.media.voiceOnly
                    ? tr("Voice only: {0}'s video is paused to keep the call clear", peerName)
                    : tr("{0}'s camera is off", peerName)}
            </span>
          </div>
        </div>
      )}
      {peer && !peer.media.mic && state.status === 'connected' && (
        <span className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-[11px] text-ink-100 backdrop-blur">
          <MicOffIcon /> {peerName}{' '}{tr("is muted")}</span>
      )}
      {blocked && (
        <button
          onClick={() => {
            ref.current
              ?.play()
              .then(() => setBlocked(false))
              .catch(() => {});
          }}
          className="absolute bottom-2 left-2 h-8 rounded-lg bg-accent px-3 text-xs font-medium text-ink-950"
        >{tr("Click to turn on sound")}</button>
      )}
    </div>
  );
}

// Yourself, small in the corner (mirrored like a mirror, except a shared screen).
function LocalView({ state }: { state: CallState }) {
  const tr = useT();
  const ref = useRef<HTMLVideoElement>(null);
  const meSpeaking = useSpeaking(state.local, state.media.mic);
  useEffect(() => {
    const el = ref.current;
    if (el) el.srcObject = state.local;
  }, [state.local]);
  if (!state.local) {
    return (
      <span className="absolute bottom-2 right-2 rounded-lg bg-black/70 px-2 py-1 text-[11px] text-ink-300 backdrop-blur">
        {state.media.mic ? tr("Your camera is off") : tr("Camera and mic off")}
      </span>
    );
  }
  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted
      aria-label={state.media.screen ? tr("Your shared screen") : tr("Your camera")}
      className={cn('absolute bottom-2 right-2 w-1/4 min-w-[5rem] max-w-[13rem] rounded-lg border bg-ink-900 object-cover shadow-float transition-[border-color] duration-fast', meSpeaking ? 'border-success' : 'border-white/15', !state.media.screen && '-scale-x-100')}
    />
  );
}

function Toggle({ on, onClick, label, icon, accent }: { on: boolean; onClick: () => void; label: string; icon: React.ReactNode; accent?: boolean }) {
  const style = accent
    ? on
      ? 'border-mentor bg-mentor-soft text-mentor'
      : 'border-line-strong text-ink-300 hover:border-ink-500/60'
    : on
      ? 'border-line-strong text-ink-100 hover:border-ink-500/60 hover:bg-ink-800/60'
      : 'border-red-400/50 bg-red-400/10 text-red-300';
  return (
    <button onClick={onClick} aria-pressed={on} title={label} className={`flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition-colors duration-fast ${style}`}>
      {icon}
      <span>{label}</span>
    </button>
  );
}

const svg = { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;
const MicIcon = () => (
  <svg {...svg}>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </svg>
);
const MicOffIcon = () => (
  <svg {...svg}>
    <path d="M3 3l18 18M9 9v2a3 3 0 0 0 5.1 2.1M15 9.3V6a3 3 0 0 0-5.7-1.3M5 11a7 7 0 0 0 11.2 5.6M19 11a7 7 0 0 1-.6 2.8M12 18v3" />
  </svg>
);
const CamIcon = () => (
  <svg {...svg}>
    <rect x="2" y="6" width="14" height="12" rx="2" />
    <path d="M16 10l6-3v10l-6-3z" />
  </svg>
);
const CamOffIcon = () => (
  <svg {...svg}>
    <path d="M3 3l18 18M16 16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2M10 6h4a2 2 0 0 1 2 2v2l6-3v10" />
  </svg>
);
const ScreenIcon = () => (
  <svg {...svg}>
    <rect x="2" y="4" width="20" height="13" rx="2" />
    <path d="M8 21h8M12 17v4" />
  </svg>
);

// Step 9K: connection quality, voice only on demand, and whether it may switch by itself.
const LEVEL = { good: { text: 'Good connection', cls: 'bg-student' }, fair: { text: 'Fair connection', cls: 'bg-amber-300' }, poor: { text: 'Weak connection', cls: 'bg-red-400' } };
function QualityControl({ state, onVoiceOnly, onAuto }: { state: CallState; onVoiceOnly: () => void; onAuto: (on: boolean) => void }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const q = state.quality;
  const level = q ? LEVEL[q.level] : null;
  return (
    <div className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={level ? tr("{0}. Call settings", level.text) : tr("Call connection settings")}
        className={`flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs ${state.voiceOnly !== 'off' ? 'border-amber-300/60 text-amber-300' : 'border-line-strong text-ink-300 hover:border-ink-500/60'}`}
      >
        <span aria-hidden className={`h-2 w-2 rounded-full ${level?.cls ?? 'bg-ink-700'}`} />
        {state.voiceOnly !== 'off' ? tr("Voice only") : tr("Connection")}
      </button>
      {open && (
        <div className="absolute bottom-full left-0 z-20 mb-1 w-64 rounded-xl border border-line-strong bg-overlay p-3 text-xs shadow-float">
          <p className="font-medium text-ink-100">{level?.text ?? tr("Measuring…")}</p>
          {q && (
            <p className="mt-0.5 text-ink-500">
              {q.rttMs !== null && tr("{0} ms round trip · ", q.rttMs)}
              {q.lossPct !== null && tr("{0}% lost · ", q.lossPct)}
              {q.outKbps ?? 0}{' '}{tr("kbps up ·")}{' '}{q.inKbps ?? 0}{' '}{tr("kbps down")}</p>
          )}
          <button onClick={onVoiceOnly} className="mt-2 w-full rounded-lg border border-line-strong px-2.5 py-1.5 text-left hover:border-ink-500/60">
            {state.voiceOnly === 'off' ? tr("Switch to voice only") : tr("Turn my video back on")}
          </button>
          <label className="mt-2 flex items-start gap-1.5 text-ink-300">
            <input type="checkbox" className="mt-0.5" checked={state.autoFallback} onChange={(e) => onAuto(e.target.checked)} />{tr("Switch to voice only by myself when the connection is weak")}</label>
        </div>
      )}
    </div>
  );
}

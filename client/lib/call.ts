'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Socket } from 'socket.io-client';
import { API_URL } from './api';
import { getSocket } from './socket';

// The 1-on-1 video call. Audio and video go straight between the two browsers (WebRTC); the
// server only passes the connection messages along (see call:* in server/src/realtime.ts).
//
// How a connection is made: whoever joins second makes the offer, with one audio and one video
// channel. The other side answers and sends its own audio and video on those same channels. After
// that nothing is renegotiated: muting, turning the camera off and sharing the screen only swap
// what is sent on the existing channels (replaceTrack). If both sides offer at once (an ICE restart
// after a network change, say), the student's side gives way ("perfect negotiation").

// voiceOnly (step 9K): video is held back because a connection is weak, or by choice.
export type Media = { mic: boolean; cam: boolean; screen: boolean; voiceOnly?: boolean };

// What this side measures about the call (step 9K), every 2 seconds from RTCPeerConnection.getStats().
export type Quality = { level: 'good' | 'fair' | 'poor'; rttMs: number | null; lossPct: number | null; jitterMs: number | null; outKbps: number | null; inKbps: number | null };
// 'auto': turned on by a weak connection and turned off when it recovers; 'manual': the person chose it.
export type VoiceOnly = 'off' | 'auto' | 'manual';
export type Peer = { userId: string; media: Media };

export type CallStatus =
  | 'idle' // not in the call
  | 'joining'
  | 'waiting' // in the call, the other person is not
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'replaced' // this person joined from another tab
  | 'ended'; // the session is over

export type CallState = {
  status: CallStatus;
  media: Media;
  peer: Peer | null;
  local: MediaStream | null; // what this side sends (camera, or the screen while sharing)
  remote: MediaStream | null;
  notice: string | null; // a problem worth showing (camera blocked, screen share failed…)
  error: string | null; // could not join at all
  quality: Quality | null;
  voiceOnly: VoiceOnly;
  autoFallback: boolean; // switch to voice only by itself when the connection is weak
};

type SignalMsg = { sessionId: string; description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit | null };

const NO_MEDIA: Media = { mic: false, cam: false, screen: false };

// Step 9K thresholds. Poor: 8% loss, 700 ms round trip, or under 120 kbps of room for video.
const SAMPLE_MS = 2000;
const REPORT_MS = 30_000;
const POOR = { loss: 8, rtt: 700, kbps: 120 };
const FAIR = { loss: 3, rtt: 350, kbps: 300 };
const FALLBACK_SAMPLES = 3; // 6 seconds of poor before voice only
const RESTORE_SAMPLES = 15; // 30 seconds of good before video again
const CAPPED_BPS = 250_000; // video while the connection is only fair
const AUTO_KEY = 'codeduet:autoVoiceOnly';
function readAutoFallback() {
  try {
    return typeof localStorage === 'undefined' || localStorage.getItem(AUTO_KEY) !== '0';
  } catch {
    return true;
  }
}
const JOIN_ERRORS: Record<string, string> = {
  not_started: 'The call opens when the session starts.',
  session_over: 'The session is over.',
  session_not_found: 'You are not part of this session.',
  sessions_not_configured: 'The server is not set up for calls yet.',
  timeout: 'The server did not answer. Check your connection.',
};

let iceServersCache: Promise<RTCIceServer[]> | null = null;
export function iceServers(): Promise<RTCIceServer[]> {
  iceServersCache ??= fetch(`${API_URL}/api/ice-servers`)
    .then((r) => r.json())
    .then((b: { iceServers: RTCIceServer[] }) => b.iceServers)
    .catch(() => {
      iceServersCache = null; // try again next time
      return [{ urls: 'stun:stun.l.google.com:19302' }];
    });
  return iceServersCache;
}

export function canShareScreen() {
  return typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function';
}

export function mediaError(err: unknown, what: string) {
  const name = (err as DOMException)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return `${what} is blocked. Allow it in the browser's site settings, then try again.`;
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return `No ${what.toLowerCase()} was found.`;
  if (name === 'NotReadableError') return `The ${what.toLowerCase()} is in use by another app.`;
  return `Could not start the ${what.toLowerCase()}.`;
}

const AUDIO_BASE: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
const VIDEO_BASE: MediaTrackConstraints = { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24 } };

// The camera and microphone picked in the lobby (step 9B), remembered in this browser. "ideal", so a
// device that was unplugged since falls back to the default one instead of failing.
export type DeviceChoice = { mic?: string; cam?: string };
const DEVICES_KEY = 'codeduet:devices';
export function preferredDevices(): DeviceChoice {
  try {
    return JSON.parse(localStorage.getItem(DEVICES_KEY) ?? '{}') as DeviceChoice;
  } catch {
    return {};
  }
}
export function savePreferredDevices(choice: DeviceChoice) {
  try {
    localStorage.setItem(DEVICES_KEY, JSON.stringify(choice));
  } catch {
    // Private mode: the default devices are used.
  }
}
export function audioConstraints(): MediaTrackConstraints {
  const id = preferredDevices().mic;
  return id ? { ...AUDIO_BASE, deviceId: { ideal: id } } : AUDIO_BASE;
}
export function videoConstraints(): MediaTrackConstraints {
  const id = preferredDevices().cam;
  return id ? { ...VIDEO_BASE, deviceId: { ideal: id } } : VIDEO_BASE;
}

// Remembers (for this tab) that it was in the call, so a reload rejoins.
const rememberKey = (sessionId: string) => `codeduet:call:${sessionId}`;

export class CallController {
  private socket: Socket;
  private sessionId: string;
  private state: CallState = { status: 'idle', media: NO_MEDIA, peer: null, local: null, remote: null, notice: null, error: null, quality: null, voiceOnly: 'off', autoFallback: readAutoFallback() };
  private listeners = new Set<() => void>();

  private pc: RTCPeerConnection | null = null;
  private polite = false;
  private makingOffer = false;
  private ignoreOffer = false;
  private mic: MediaStreamTrack | null = null;
  private cam: MediaStreamTrack | null = null;
  private screen: MediaStreamTrack | null = null;
  private joined = false; // wants to be in the call (survives reconnects)
  private generation = 0; // bumps on every join/leave so late async results are dropped
  private signals: Promise<void> = Promise.resolve(); // incoming signals, handled one at a time in order
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  // Step 9K: the connection-quality monitor.
  private monitor: ReturnType<typeof setInterval> | null = null;
  private prev: { t: number; out: number; in: number; lost: number; recv: number } | null = null;
  private poorStreak = 0;
  private goodStreak = 0;
  private restoreAfter = RESTORE_SAMPLES; // grows when the connection keeps dropping back
  private lastFallbackAt = 0;
  private lastReportAt = -REPORT_MS; // the first report goes at once
  private capped = false;

  constructor(socket: Socket, sessionId: string) {
    this.socket = socket;
    this.sessionId = sessionId;
    socket.on('connect', this.onReconnect);
    socket.on('disconnect', this.onDisconnect);
    socket.on('call:peer-joined', this.onPeerJoined);
    socket.on('call:peer-left', this.onPeerLeft);
    socket.on('call:signal', this.onSignal);
    socket.on('call:media', this.onPeerMedia);
    socket.on('call:replaced', this.onReplaced);
    socket.on('call:ended', this.onEnded);
  }

  // ── store for useSyncExternalStore ──
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  getSnapshot = () => this.state;
  private set(patch: Partial<CallState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  private mine(e: { sessionId?: string }) {
    return e?.sessionId === this.sessionId;
  }

  get remembered() {
    return Boolean(sessionStorage.getItem(rememberKey(this.sessionId)));
  }
  private remember(inCall: boolean) {
    if (inCall) sessionStorage.setItem(rememberKey(this.sessionId), '1');
    else sessionStorage.removeItem(rememberKey(this.sessionId));
  }

  // ── joining and leaving ──

  // Asks for the camera and microphone, then joins. Joins without them if they are blocked or
  // missing (the other person can still be seen and heard).
  async join() {
    if (this.joined) return;
    this.joined = true;
    const gen = ++this.generation;
    this.set({ status: 'joining', error: null, notice: null });
    if (!navigator.mediaDevices?.getUserMedia) {
      this.set({ notice: 'This browser cannot use a camera or microphone here (the page must be on https or localhost).' });
    } else if (!this.mic && !this.cam) {
      await this.openDevices();
      if (gen !== this.generation) {
        // Left while the browser was asking for permission.
        if (!this.joined) this.stopDevices();
        return;
      }
    }
    this.remember(true);
    this.startMonitor();
    await this.enter(gen);
  }

  private async openDevices() {
    const notices: string[] = [];
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints(), video: videoConstraints() });
      this.mic = s.getAudioTracks()[0] ?? null;
      this.cam = s.getVideoTracks()[0] ?? null;
    } catch {
      // Try each on its own: one of them may be missing or blocked.
      try {
        this.mic = (await navigator.mediaDevices.getUserMedia({ audio: audioConstraints() })).getAudioTracks()[0] ?? null;
      } catch (err) {
        notices.push(mediaError(err, 'Microphone'));
      }
      try {
        this.cam = (await navigator.mediaDevices.getUserMedia({ video: videoConstraints() })).getVideoTracks()[0] ?? null;
      } catch (err) {
        notices.push(mediaError(err, 'Camera'));
      }
    }
    this.watchEnded();
    this.set({ notice: notices.length ? notices.join(' ') : null });
    this.refreshLocal();
  }

  // A device unplugged or revoked mid-call.
  private watchEnded() {
    if (this.mic) this.mic.onended = () => this.dropTrack('mic');
    if (this.cam) this.cam.onended = () => this.dropTrack('cam');
  }

  private dropTrack(which: 'mic' | 'cam') {
    if (which === 'mic') this.mic = null;
    else this.cam = null;
    this.set({ notice: which === 'mic' ? 'The microphone stopped.' : 'The camera stopped.' });
    void this.pushTracks();
    this.refreshLocal();
    this.announce();
  }

  private async enter(gen: number) {
    let reply: { ok?: true; polite?: boolean; peer?: Peer | null; error?: string };
    try {
      reply = await this.socket.timeout(5000).emitWithAck('call:join', { sessionId: this.sessionId, media: this.mediaState() });
    } catch {
      reply = { error: 'timeout' };
    }
    if (gen !== this.generation || reply.error === 'superseded') return;
    if (!reply.ok) {
      if (reply.error === 'timeout' && this.socket.connected === false) return; // rejoins on reconnect
      this.teardown('idle');
      this.remember(false);
      this.set({ error: JOIN_ERRORS[reply.error ?? ''] ?? `Could not join the call (${reply.error}).` });
      return;
    }
    this.polite = Boolean(reply.polite);
    this.set({ peer: reply.peer ?? null, media: this.mediaState() });
    if (reply.peer) {
      // Joined second: make the offer.
      await this.newConnection(true);
    } else {
      this.closeConnection();
      this.set({ status: 'waiting', remote: null });
    }
  }

  // Leaves the call on purpose (a reload after this does not rejoin).
  leave() {
    this.remember(false);
    if (this.joined && this.socket.connected) this.socket.emit('call:leave', { sessionId: this.sessionId });
    this.teardown('idle');
  }

  // The room is closing (navigating away or reloading): out of the call, but remembered.
  destroy() {
    if (this.joined && this.socket.connected) this.socket.emit('call:leave', { sessionId: this.sessionId });
    this.teardown('idle');
    this.socket.off('connect', this.onReconnect);
    this.socket.off('disconnect', this.onDisconnect);
    this.socket.off('call:peer-joined', this.onPeerJoined);
    this.socket.off('call:peer-left', this.onPeerLeft);
    this.socket.off('call:signal', this.onSignal);
    this.socket.off('call:media', this.onPeerMedia);
    this.socket.off('call:replaced', this.onReplaced);
    this.socket.off('call:ended', this.onEnded);
    this.listeners.clear();
  }

  private teardown(status: CallStatus) {
    this.joined = false;
    this.generation++;
    this.stopMonitor();
    this.closeConnection();
    this.stopDevices();
    this.set({ status, peer: null, remote: null, local: null, media: NO_MEDIA, notice: null, quality: null, voiceOnly: 'off' });
  }

  // ── the peer connection ──

  private async newConnection(offerer: boolean): Promise<RTCPeerConnection | null> {
    this.closeConnection();
    const gen = this.generation;
    const config = { iceServers: await iceServers() };
    if (gen !== this.generation || !this.joined) return null;
    const pc = new RTCPeerConnection(config);
    this.pc = pc;
    this.makingOffer = false;
    this.ignoreOffer = false;
    const remote = new MediaStream();
    this.set({ remote, status: 'connecting' });

    pc.ontrack = ({ track }) => {
      if (pc !== this.pc) return;
      if (!remote.getTracks().includes(track)) remote.addTrack(track);
      this.set({ remote: new MediaStream(remote.getTracks()) }); // a new object so React sees it
    };
    pc.onicecandidate = ({ candidate }) => {
      if (pc === this.pc) this.signal({ candidate: candidate ? candidate.toJSON() : null });
    };
    pc.onnegotiationneeded = async () => {
      try {
        this.makingOffer = true;
        await pc.setLocalDescription();
        if (pc === this.pc) this.signal({ description: pc.localDescription?.toJSON() });
      } catch (err) {
        console.warn('call: could not make an offer', err);
      } finally {
        this.makingOffer = false;
      }
    };
    pc.onconnectionstatechange = () => {
      if (pc !== this.pc) return;
      const s = pc.connectionState;
      if (s === 'connected') {
        this.clearRestart();
        this.set({ status: 'connected' });
      } else if (s === 'disconnected') {
        // Often recovers on its own within a few seconds; if not, restart ICE.
        this.set({ status: 'reconnecting' });
        this.scheduleRestart(5000);
      } else if (s === 'failed') {
        this.set({ status: 'reconnecting' });
        this.scheduleRestart(0);
      }
    };

    if (offerer) {
      // The two channels the whole call uses; adding them starts the offer (negotiationneeded).
      pc.addTransceiver('audio', { direction: 'sendrecv' });
      pc.addTransceiver('video', { direction: 'sendrecv' });
      await this.pushTracks();
    }
    return pc;
  }

  private scheduleRestart(ms: number) {
    this.clearRestart();
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      const pc = this.pc;
      if (pc && pc.connectionState !== 'connected' && this.socket.connected) pc.restartIce();
    }, ms);
  }

  private clearRestart() {
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
  }

  private closeConnection() {
    this.clearRestart();
    const pc = this.pc;
    this.pc = null;
    if (pc) {
      pc.ontrack = null;
      pc.onicecandidate = null;
      pc.onnegotiationneeded = null;
      pc.onconnectionstatechange = null;
      pc.close();
    }
  }

  private signal(data: { description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit | null }) {
    this.socket.emit('call:signal', { sessionId: this.sessionId, ...data });
  }

  private onSignal = (msg: SignalMsg) => {
    if (!this.mine(msg)) return;
    this.signals = this.signals.then(() => this.handleSignal(msg)).catch((err) => console.warn('call: signalling failed', err));
  };

  private async handleSignal(msg: SignalMsg) {
    if (!this.joined) return;
    // The other side joined and is making the offer: answer on a fresh connection.
    const pc = this.pc ?? (await this.newConnection(false));
    if (!pc) return;
    if (msg.description) {
      const d = msg.description;
      const collision = d.type === 'offer' && (this.makingOffer || pc.signalingState !== 'stable');
      this.ignoreOffer = !this.polite && collision;
      if (this.ignoreOffer) return;
      await pc.setRemoteDescription(d); // rolls back our own offer first if we are the polite side
      if (d.type === 'offer') {
        await this.pushTracks();
        await pc.setLocalDescription();
        if (pc === this.pc) this.signal({ description: pc.localDescription?.toJSON() });
      }
    } else if (msg.candidate !== undefined) {
      try {
        await pc.addIceCandidate(msg.candidate ?? undefined);
      } catch (err) {
        if (!this.ignoreOffer) console.warn('call: bad ICE candidate', err);
      }
    }
  }

  // What we send on each channel: the microphone, and the screen (while sharing) or the camera.
  private async pushTracks() {
    const pc = this.pc;
    if (!pc) return;
    for (const t of pc.getTransceivers()) {
      if (t.currentDirection === 'stopped') continue;
      const kind = t.receiver.track.kind;
      // Voice only (step 9K): the video channel stays open but sends nothing.
      const track = kind === 'audio' ? this.mic : this.state.voiceOnly !== 'off' ? null : (this.screen ?? this.cam);
      if (t.direction === 'recvonly' || t.direction === 'inactive') t.direction = 'sendrecv';
      if (t.sender.track !== track) {
        try {
          await t.sender.replaceTrack(track);
        } catch (err) {
          console.warn('call: could not switch track', err);
        }
      }
    }
  }

  // ── peer events ──

  private onPeerJoined = (msg: { sessionId: string; userId: string; media: Media }) => {
    if (!this.mine(msg) || !this.joined) return;
    // They will offer; drop the old connection and wait for it.
    this.closeConnection();
    this.set({ peer: { userId: msg.userId, media: msg.media }, remote: null, status: 'connecting' });
  };

  private onPeerLeft = (msg: { sessionId: string }) => {
    if (!this.mine(msg) || !this.joined) return;
    this.closeConnection();
    this.set({ peer: null, remote: null, status: 'waiting' });
  };

  private onPeerMedia = (msg: { sessionId: string; userId: string; media: Media }) => {
    if (!this.mine(msg)) return;
    this.set({ peer: { userId: msg.userId, media: msg.media } });
  };

  private onReplaced = (msg: { sessionId: string }) => {
    if (!this.mine(msg)) return;
    this.remember(false); // the other tab has the call now
    this.teardown('replaced');
  };

  private onEnded = (msg: { sessionId: string }) => {
    if (!this.mine(msg)) return;
    this.remember(false);
    this.teardown('ended');
  };

  // The socket dropped: the server has taken us out of the call. Keep the devices and rejoin on
  // reconnect.
  private onDisconnect = () => {
    if (this.joined) this.set({ status: 'reconnecting' });
  };

  private onReconnect = () => {
    if (!this.joined) return;
    const gen = ++this.generation;
    void this.enter(gen);
  };

  // ── controls ──

  private mediaState(): Media {
    return { mic: Boolean(this.mic?.enabled && this.mic.readyState === 'live'), cam: Boolean(this.cam), screen: Boolean(this.screen), voiceOnly: this.state.voiceOnly !== 'off' };
  }

  private announce() {
    const media = this.mediaState();
    this.set({ media });
    if (this.joined && this.socket.connected) this.socket.emit('call:media', { sessionId: this.sessionId, media });
  }

  private refreshLocal() {
    const track = this.screen ?? this.cam;
    this.set({ local: track ? new MediaStream([track]) : null });
  }

  // ── voice only on a weak connection (step 9K) ──

  async toggleVoiceOnly() {
    await this.setVoiceOnly(this.state.voiceOnly === 'off' ? 'manual' : 'off');
    this.poorStreak = 0;
    this.goodStreak = 0;
  }

  setAutoFallback(on: boolean) {
    try {
      localStorage.setItem(AUTO_KEY, on ? '1' : '0');
    } catch {
      // private mode
    }
    this.set({ autoFallback: on });
    if (!on && this.state.voiceOnly === 'auto') void this.setVoiceOnly('off');
  }

  private async setVoiceOnly(mode: VoiceOnly) {
    if (mode === this.state.voiceOnly) return;
    this.set({ voiceOnly: mode });
    await this.pushTracks();
    this.announce();
  }

  private startMonitor() {
    this.stopMonitor();
    this.monitor = setInterval(() => void this.sample(), SAMPLE_MS);
  }

  private stopMonitor() {
    if (this.monitor) clearInterval(this.monitor);
    this.monitor = null;
    this.prev = null;
    this.poorStreak = 0;
    this.goodStreak = 0;
    this.capped = false;
  }

  private async sample() {
    const pc = this.pc;
    if (!pc || pc.connectionState !== 'connected') {
      this.prev = null;
      return;
    }
    let report: RTCStatsReport;
    try {
      report = await pc.getStats();
    } catch {
      return;
    }
    if (pc !== this.pc) return;
    const now = performance.now();
    let rtt: number | null = null;
    let avail: number | null = null;
    let jitter: number | null = null;
    let remoteLoss: number | null = null;
    let out = 0;
    let inn = 0;
    let lost = 0;
    let recv = 0;
    report.forEach((r: Record<string, unknown> & { type: string }) => {
      if (r.type === 'candidate-pair' && r.state === 'succeeded' && (r.nominated || r.selected)) {
        if (typeof r.currentRoundTripTime === 'number') rtt = r.currentRoundTripTime * 1000;
        if (typeof r.availableOutgoingBitrate === 'number') avail = r.availableOutgoingBitrate;
      } else if (r.type === 'outbound-rtp') {
        out += Number(r.bytesSent ?? 0);
      } else if (r.type === 'inbound-rtp') {
        inn += Number(r.bytesReceived ?? 0);
        lost += Math.max(0, Number(r.packetsLost ?? 0));
        recv += Number(r.packetsReceived ?? 0);
        if (r.kind === 'audio' && typeof r.jitter === 'number') jitter = r.jitter * 1000;
      } else if (r.type === 'remote-inbound-rtp' && typeof r.fractionLost === 'number') {
        // What the other side lost of what we send.
        remoteLoss = Math.max(remoteLoss ?? 0, r.fractionLost * 100);
      }
    });
    const prev = this.prev;
    this.prev = { t: now, out, in: inn, lost, recv };
    if (!prev) return;
    const secs = Math.max(0.5, (now - prev.t) / 1000);
    const dLost = Math.max(0, lost - prev.lost);
    const dRecv = Math.max(0, recv - prev.recv);
    const lossIn = dLost + dRecv >= 20 ? (dLost / (dLost + dRecv)) * 100 : null;
    const lossPct = lossIn === null && remoteLoss === null ? null : Math.max(lossIn ?? 0, remoteLoss ?? 0);
    const wantsVideo = Boolean(this.cam || this.screen);
    const a = avail as number | null;
    const r = rtt as number | null;
    const level: Quality['level'] =
      (lossPct ?? 0) >= POOR.loss || (r ?? 0) >= POOR.rtt || (wantsVideo && this.state.voiceOnly === 'off' && a !== null && a < POOR.kbps * 1000)
        ? 'poor'
        : (lossPct ?? 0) >= FAIR.loss || (r ?? 0) >= FAIR.rtt || (a !== null && a < FAIR.kbps * 1000)
          ? 'fair'
          : 'good';
    const quality: Quality = {
      level,
      rttMs: r === null ? null : Math.round(r),
      lossPct: lossPct === null ? null : Math.round(lossPct * 10) / 10,
      jitterMs: jitter === null ? null : Math.round(jitter),
      outKbps: Math.round(((out - prev.out) * 8) / 1000 / secs),
      inKbps: Math.round(((inn - prev.in) * 8) / 1000 / secs),
    };
    this.set({ quality });
    await this.adapt(level, wantsVideo);
    if (now - this.lastReportAt >= REPORT_MS && this.socket.connected) {
      this.lastReportAt = now;
      const { level: _level, ...numbers } = quality;
      void _level;
      this.socket.emit('call:quality', { sessionId: this.sessionId, quality: { ...numbers, videoSending: wantsVideo && this.state.voiceOnly === 'off', voiceOnly: this.state.voiceOnly !== 'off' } });
    }
  }

  // Fair: send less video. Poor for a few seconds: voice only. Good for a while: video again.
  private async adapt(level: Quality['level'], wantsVideo: boolean) {
    await this.capVideo(level !== 'good');
    if (level === 'poor') {
      this.poorStreak += 1;
      this.goodStreak = 0;
    } else if (level === 'good') {
      this.goodStreak += 1;
      this.poorStreak = 0;
    } else {
      this.poorStreak = 0;
      this.goodStreak = 0;
    }
    if (!this.state.autoFallback) return;
    if (this.state.voiceOnly === 'off' && wantsVideo && this.poorStreak >= FALLBACK_SAMPLES) {
      const t = performance.now();
      // Dropping back again soon after recovering: wait longer before trying video next time.
      this.restoreAfter = t - this.lastFallbackAt < 120_000 ? Math.min(this.restoreAfter * 2, RESTORE_SAMPLES * 4) : RESTORE_SAMPLES;
      this.lastFallbackAt = t;
      this.goodStreak = 0;
      await this.setVoiceOnly('auto');
    } else if (this.state.voiceOnly === 'auto' && this.goodStreak >= this.restoreAfter) {
      this.poorStreak = 0;
      await this.setVoiceOnly('off');
    }
  }

  private async capVideo(cap: boolean) {
    if (cap === this.capped || !this.pc) return;
    this.capped = cap;
    for (const t of this.pc.getTransceivers()) {
      if (t.receiver.track.kind !== 'video' || t.currentDirection === 'stopped') continue;
      try {
        const p = t.sender.getParameters();
        if (!p.encodings?.length) continue;
        p.encodings = p.encodings.map((e) => ({ ...e, maxBitrate: cap ? CAPPED_BPS : undefined }));
        await t.sender.setParameters(p);
      } catch {
        // not every browser allows changing it mid-call
      }
    }
  }

  async toggleMic() {
    if (this.mic) {
      this.mic.enabled = !this.mic.enabled;
    } else {
      try {
        this.mic = (await navigator.mediaDevices.getUserMedia({ audio: audioConstraints() })).getAudioTracks()[0] ?? null;
        this.watchEnded();
        this.set({ notice: null });
        await this.pushTracks();
      } catch (err) {
        this.set({ notice: mediaError(err, 'Microphone') });
      }
    }
    this.announce();
  }

  // Turning the camera off releases it (the camera light goes out).
  async toggleCam() {
    if (this.cam) {
      this.cam.onended = null;
      this.cam.stop();
      this.cam = null;
    } else {
      try {
        this.cam = (await navigator.mediaDevices.getUserMedia({ video: videoConstraints() })).getVideoTracks()[0] ?? null;
        this.watchEnded();
        this.set({ notice: null });
      } catch (err) {
        this.set({ notice: mediaError(err, 'Camera') });
      }
    }
    await this.pushTracks();
    this.refreshLocal();
    this.announce();
  }

  async toggleScreen() {
    if (this.screen) {
      this.stopScreen();
      return;
    }
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15 } }, audio: false });
      const track = s.getVideoTracks()[0];
      if (!track) return;
      track.contentHint = 'detail'; // keep text sharp rather than motion smooth
      track.onended = () => this.stopScreen(); // the browser's own "Stop sharing" button
      this.screen = track;
      this.set({ notice: null });
    } catch (err) {
      const name = (err as DOMException)?.name;
      // Closing the picker is not an error worth showing.
      if (name !== 'NotAllowedError' && name !== 'AbortError') this.set({ notice: 'Could not share the screen.' });
      return;
    }
    await this.pushTracks();
    this.refreshLocal();
    this.announce();
  }

  private stopScreen() {
    if (!this.screen) return;
    this.screen.onended = null;
    this.screen.stop();
    this.screen = null;
    void this.pushTracks();
    this.refreshLocal();
    this.announce();
  }

  private stopDevices() {
    for (const t of [this.mic, this.cam, this.screen]) {
      if (t) {
        t.onended = null;
        t.stop();
      }
    }
    this.mic = this.cam = this.screen = null;
  }
}

// One call controller per open room. It stays out of the call until join() is called, and rejoins
// on its own after a reload if this tab was in the call.
export function useCall(sessionId: string, live: boolean) {
  const [controller, setController] = useState<CallController | null>(null);

  useEffect(() => {
    if (!live) return;
    const c = new CallController(getSocket(), sessionId);
    setController(c);
    if (c.remembered) void c.join();
    return () => {
      c.destroy();
      setController(null);
    };
  }, [sessionId, live]);

  const state = useSyncExternalStore(controller?.subscribe ?? noopSubscribe, controller?.getSnapshot ?? idleSnapshot, idleSnapshot);
  return { controller, state };
}

const IDLE: CallState = { status: 'idle', media: NO_MEDIA, peer: null, local: null, remote: null, notice: null, error: null, quality: null, voiceOnly: 'off', autoFallback: true };
const idleSnapshot = () => IDLE;
const noopSubscribe = () => () => {};

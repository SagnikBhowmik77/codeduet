'use client';

import { BellRing, Download, Share, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useState } from 'react';
import { notificationsApi } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { FormError } from './AuthShell';
import { LogoMark } from './Logo';
import { errorText } from './Progress';
import { Button } from './ui/Button';
import { Card } from './ui/Data';

// Step 9P, redesigned in phase 5: the installable app and Web Push on this device.
// ServiceWorkerSetup registers public/sw.js on every page (that is what makes the app
// installable) and keeps the browser's install offer for InstallPrompt.
//   usePush        push on this device: support, permission, turn on and off, a test
//   PushDevice     the "push on this device" box of the notification settings
//   PushPrePrompt  asks in context ("a reminder before this session?") before the browser asks
//   InstallPrompt  "Install CodeDuet": a bottom sheet on phones, a card on computers; after the
//                  second visit or the first finished session, never on the first load

const SW_URL = '/sw.js';

// Its own file, so the root layout does not pull this module's API and settings code into every page.
export { ServiceWorkerSetup } from './ServiceWorkerSetup';

function keyBytes(base64url: string) {
  const s = atob((base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
const sameKey = (a: ArrayBuffer | null, b: Uint8Array) => Boolean(a) && new Uint8Array(a!).every((x, i) => x === b[i]) && a!.byteLength === b.length;

type Support = 'checking' | 'yes' | 'no' | 'ios_install';

const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

function detect(): Support {
  if (typeof window === 'undefined') return 'checking';
  const ok = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (ok) return 'yes';
  // iPhone and iPad have push only for apps added to the Home Screen.
  return isIos() ? 'ios_install' : 'no';
}

async function registration() {
  await navigator.serviceWorker.register(SW_URL, { scope: '/' });
  return navigator.serviceWorker.ready;
}

async function sendToServer(sub: PushSubscription) {
  const j = sub.toJSON();
  if (!j.endpoint || !j.keys?.p256dh || !j.keys?.auth) throw new Error('The browser gave an incomplete subscription');
  await notificationsApi.subscribe({ endpoint: j.endpoint, keys: { p256dh: j.keys.p256dh, auth: j.keys.auth } });
}

// Called when someone signs out, so this device stops getting their notifications.
export async function forgetPushOnThisDevice() {
  try {
    if (!('serviceWorker' in navigator)) return;
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    await notificationsApi.unsubscribe(sub.endpoint).catch(() => {});
    await sub.unsubscribe();
  } catch {
    // signing out must never fail because of this
  }
}

// Push on this device. `available` is whether the server has push set up (null: not known yet).
export function usePush(available: boolean | null) {
  const [support, setSupport] = useState<Support>('checking');
  const [permission, setPermission] = useState<NotificationPermission>('default');
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const s = detect();
    setSupport(s);
    if (s !== 'yes' || !available) return;
    setPermission(Notification.permission);
    void (async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      const subscribed = Boolean(sub) && Notification.permission === 'granted';
      setOn(subscribed);
      // Tell the server again: it may have forgotten it, or another account used this browser.
      if (subscribed) sendToServer(sub!).catch(() => {});
    })();
  }, [available]);

  const run = useCallback(async (job: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      setNote(await job());
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }, []);

  const turnOn = useCallback(
    (then?: () => void) =>
      run(async () => {
        const { publicKey } = await notificationsApi.pushKey();
        if (!publicKey) throw new Error('Push notifications are not set up on this server yet.');
        const p = await Notification.requestPermission();
        setPermission(p);
        if (p !== 'granted') return null;
        const reg = await registration();
        const key = keyBytes(publicKey);
        let sub = await reg.pushManager.getSubscription();
        if (sub && !sameKey(sub.options.applicationServerKey, key)) {
          await sub.unsubscribe();
          sub = null;
        }
        try {
          sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
        } catch (e) {
          // Chrome says "permission denied" in private (incognito) windows even after Allow.
          if (/permission/i.test(String(e))) throw new Error('This window cannot get push notifications (private and incognito windows cannot). Try a normal window.');
          throw e;
        }
        await sendToServer(sub);
        setOn(true);
        then?.();
        return 'Push is on for this device.';
      }),
    [run],
  );

  const turnOff = useCallback(
    () =>
      run(async () => {
        await forgetPushOnThisDevice();
        setOn(false);
        return 'Push is off for this device.';
      }),
    [run],
  );

  const test = useCallback(
    () =>
      run(async () => {
        const r = await notificationsApi.testPush();
        return r.sent === 1 ? 'Sent to 1 device.' : `Sent to ${r.sent} devices.`;
      }),
    [run],
  );

  return { support, permission, on, busy, note, error, turnOn, turnOff, test };
}

// The notes above are English; this turns them into the reader's language.
function useNoteText() {
  const tr = useT();
  return (note: string | null) => {
    if (!note) return null;
    const m = /^Sent to (\d+) devices\.$/.exec(note);
    return m ? tr('Sent to {0} devices.', Number(m[1])) : tr(note);
  };
}

export function PushDevice({ available, onTurnedOn }: { available: boolean; onTurnedOn: () => void }) {
  const tr = useT();
  const noteText = useNoteText();
  const push = usePush(available);
  const { support, permission, on, busy } = push;

  let status: string;
  if (!available) status = 'Push notifications are not set up on this server yet.';
  else if (support === 'checking') status = 'Checking this browser…';
  else if (support === 'ios_install') status = 'On iPhone and iPad, add CodeDuet to the Home Screen first (Share, then Add to Home Screen), and turn push on from there.';
  else if (support === 'no') status = 'This browser cannot get push notifications.';
  else if (permission === 'denied') status = 'Notifications are blocked for CodeDuet in this browser. Allow them in the site settings (the icon left of the address), then come back.';
  else status = on ? 'This device gets push notifications.' : 'This device does not get push notifications yet.';

  const canUse = available && support === 'yes' && permission !== 'denied' && on !== null;
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line bg-ink-950/60 p-3">
      <h3 className="flex items-center gap-2 text-sm font-medium text-ink-100">
        <BellRing aria-hidden className="size-4 text-accent" />
        {tr('Push on this device')}
      </h3>
      <p className="text-xs text-ink-300">{tr(status)}</p>
      {canUse && (
        <div className="flex flex-wrap gap-2">
          {on ? (
            <>
              <Button type="button" size="sm" disabled={busy} onClick={() => void push.test()}>
                {tr('Send a test')}
              </Button>
              <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void push.turnOff()}>
                {tr('Turn off on this device')}
              </Button>
            </>
          ) : (
            <Button type="button" size="sm" loading={busy} onClick={() => void push.turnOn(onTurnedOn)}>
              {tr('Turn on for this device')}
            </Button>
          )}
        </div>
      )}
      <p role="status" className="text-xs text-success">
        {noteText(push.note)}
      </p>
      <FormError message={push.error && tr(push.error)} />
    </div>
  );
}

// "Not now" is remembered on this device for two weeks, so the question does not nag.
const PRE_KEY = 'cd_push_preprompt';
const PRE_QUIET_MS = 14 * 86_400_000;

// Asks in context first ("Get a reminder before your session?"); the browser's own question
// comes only after "Turn on", so a "Block" there is never the first thing someone sees.
export function PushPrePrompt({ title, body, className }: { title: string; body: string; className?: string }) {
  const tr = useT();
  const noteText = useNoteText();
  const [available, setAvailable] = useState<boolean | null>(null);
  const [quiet, setQuiet] = useState(true);
  const push = usePush(available);

  useEffect(() => {
    setQuiet(Date.now() - Number(localStorage.getItem(PRE_KEY) ?? 0) < PRE_QUIET_MS);
    notificationsApi.pushKey().then(
      (r) => setAvailable(Boolean(r.publicKey)),
      () => setAvailable(false),
    );
  }, []);

  const turnedOn = () => {
    // The account-wide switch follows: this person clearly wants push.
    notificationsApi
      .prefs()
      .then((p) => (p.push ? null : notificationsApi.setPrefs({ email: p.email, push: true, mutedKinds: p.mutedKinds })))
      .catch(() => {});
  };

  const done = push.note === 'Push is on for this device.';
  const ask = available && push.support === 'yes' && push.permission === 'default' && push.on === false;
  if (quiet || (!ask && !done)) return null;
  return (
    <Card className={className}>
      <div className="flex items-start gap-3 p-4">
        <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent">
          <BellRing className="size-[18px]" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          {done ? (
            <p role="status" className="text-sm text-ink-100">
              {noteText(push.note)} {tr('You will get a nudge 10 minutes before each session.')}
            </p>
          ) : (
            <>
              <div>
                <h2 className="text-sm font-semibold text-ink-100">{tr(title)}</h2>
                <p className="text-sm text-ink-300">{tr(body)}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" loading={push.busy} onClick={() => void push.turnOn(turnedOn)}>
                  {tr('Turn on notifications')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    localStorage.setItem(PRE_KEY, String(Date.now()));
                    setQuiet(true);
                  }}
                >
                  {tr('Not now')}
                </Button>
              </div>
              <FormError message={push.error && tr(push.error)} />
            </>
          )}
        </div>
      </div>
    </Card>
  );
}

// ---- Install ----

const VISITS_KEY = 'cd_visits';
const DISMISSED_KEY = 'cd_install_dismissed';
const SESSION_DONE_KEY = 'cd_session_done';

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };
declare global {
  interface Window {
    __cdInstall?: InstallEvent | null;
  }
}

// Marks that this device has seen a finished session (the recap calls it).
export function noteFinishedSession() {
  try {
    localStorage.setItem(SESSION_DONE_KEY, '1');
  } catch {
    // storage can be off; the prompt then waits for the second visit
  }
}

export function InstallPrompt() {
  const tr = useT();
  const reduce = useReducedMotion();
  const [mode, setMode] = useState<'native' | 'ios' | null>(null);

  useEffect(() => {
    if (standalone() || localStorage.getItem(DISMISSED_KEY)) return;
    // A visit is a browser session: counted once, however many pages it opens.
    if (!sessionStorage.getItem(VISITS_KEY)) {
      sessionStorage.setItem(VISITS_KEY, '1');
      localStorage.setItem(VISITS_KEY, String(Number(localStorage.getItem(VISITS_KEY) ?? 0) + 1));
    }
    const due = () => Number(localStorage.getItem(VISITS_KEY) ?? 0) >= 2 || localStorage.getItem(SESSION_DONE_KEY) === '1';
    const decide = () => {
      if (!due() || localStorage.getItem(DISMISSED_KEY)) return;
      if (window.__cdInstall) setMode('native');
      else if (isIos()) setMode('ios');
    };
    // Never on the first paint: give the page a moment to settle first.
    const t = setTimeout(decide, 4000);
    window.addEventListener('codeduet:installable', decide);
    const installed = () => setMode(null);
    window.addEventListener('appinstalled', installed);
    return () => {
      clearTimeout(t);
      window.removeEventListener('codeduet:installable', decide);
      window.removeEventListener('appinstalled', installed);
    };
  }, []);

  const dismiss = () => {
    localStorage.setItem(DISMISSED_KEY, String(Date.now()));
    setMode(null);
  };
  const install = async () => {
    const e = window.__cdInstall;
    if (!e) return dismiss();
    await e.prompt();
    const { outcome } = await e.userChoice;
    window.__cdInstall = null;
    if (outcome === 'accepted') setMode(null);
    else dismiss();
  };

  return (
    <AnimatePresence>
      {mode && (
        <motion.section
          aria-labelledby="install-title"
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, y: 24 }}
          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-x-0 bottom-0 z-toast rounded-t-2xl border border-b-0 border-line-strong bg-overlay p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-float sm:inset-x-auto sm:bottom-4 sm:right-4 sm:w-[22rem] sm:rounded-2xl sm:border-b"
        >
          <span aria-hidden className="mx-auto mb-3 block h-1 w-10 rounded-full bg-ink-700 sm:hidden" />
          <div className="flex items-start gap-3">
            <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-xl border border-line bg-ink-950">
              <LogoMark size={24} />
            </span>
            <div className="min-w-0 flex-1">
              <h2 id="install-title" className="text-sm font-semibold text-ink-100">
                {tr('Install CodeDuet')}
              </h2>
              <p className="mt-0.5 text-sm text-ink-300">
                {mode === 'ios' ? tr('Tap Share, then “Add to Home Screen”. It opens in its own window, and can send you reminders.') : tr('It opens in its own window, starts from your home screen or dock, and can send you reminders.')}
              </p>
            </div>
            <button type="button" onClick={dismiss} aria-label={tr('Not now')} className="-mr-1 -mt-1 grid size-8 shrink-0 place-items-center rounded-lg text-ink-500 hover:bg-ink-800 hover:text-ink-100">
              <X aria-hidden className="size-4" />
            </button>
          </div>
          <div className="mt-3 flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={dismiss}>
              {tr('Not now')}
            </Button>
            {mode === 'native' ? (
              <Button size="sm" onClick={() => void install()}>
                <Download aria-hidden />
                {tr('Install')}
              </Button>
            ) : (
              <Button size="sm" onClick={dismiss}>
                <Share aria-hidden />
                {tr('Got it')}
              </Button>
            )}
          </div>
        </motion.section>
      )}
    </AnimatePresence>
  );
}

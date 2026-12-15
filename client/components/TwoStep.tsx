'use client';

import { Check, Copy, Download, KeyRound, Laptop, ShieldAlert, ShieldCheck, ShieldOff, Smartphone } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { securityApi, trustApi, type SecurityStatus } from '@/lib/api';
import { createClient } from '@/lib/supabase/client';
import { closeSocket } from '@/lib/socket';
import { formatWhen } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { AuthShell, FormError, SubmitButton } from './AuthShell';
import { errorText, PageShell } from './Progress';
import { forgetPushOnThisDevice } from './Pwa';
import { Button, cn } from './ui/Button';
import { Badge, Card, Skeleton } from './ui/Data';
import { Checkbox, Input } from './ui/Field';
import { EmptyState, PageHeader, Stepper } from './ui/States';

// Step 9Q, redesigned in phase 5: two-step sign-in with an authenticator app (TOTP through
// Supabase Auth MFA, free), plus backup codes and recent sign-ins (server/src/security.ts).
//   TwoStepPage (/mfa)          the code after the password, or a backup code (lost phone)
//   SecurityPage (/security)    status card, recent sign-ins, the 3-step setup, turning it off
//   AdminTwoStepRequired        what an admin without it sees instead of the admin tools
// The server refuses a token without the code step for anyone who has an app set up, and admins
// must have it to do anything as an admin.

type Factor = { id: string; factor_type: string; status: string; friendly_name?: string };

const BAD_CODE = 'That code did not work. Use the newest code, and check that the time on your phone is right.';

function safeNext(value: string | null) {
  return value && value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/mfa') ? value : '/dashboard';
}

// "Edge · Windows": enough to recognise a device, nothing more.
export function deviceName(ua: string | null | undefined) {
  if (!ua) return null;
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : null;
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'ChromeOS' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : null;
  if (browser && os) return `${browser} · ${os}`;
  return browser ?? os ?? null;
}
const isPhone = (ua: string | null | undefined) => Boolean(ua && /iPhone|Android|iPad/.test(ua));

// Six boxes drawn over one real input (redesign, phase 2): typing, pasting and a phone's or
// password manager's one-time-code fill all go into a single field, which screen readers read as
// one. Phase 5: the sixth digit sends it (onComplete), and a wrong code shakes the row.
function CodeInput({ id, value, onChange, onComplete, invalid, autoFocus, disabled }: { id: string; value: string; onChange: (v: string) => void; onComplete?: (code: string) => void; invalid?: boolean; autoFocus?: boolean; disabled?: boolean }) {
  const [focused, setFocused] = useState(false);
  const active = Math.min(value.length, 5);
  return (
    <div className={cn('relative w-full max-w-[19rem]', invalid && 'animate-shake')}>
      <div aria-hidden="true" className="grid grid-cols-6 gap-2">
        {Array.from({ length: 6 }, (_, i) => (
          <span
            key={i}
            className={cn(
              'grid h-12 place-items-center rounded-xl border bg-ink-950/60 font-mono text-xl text-ink-100 transition-[border-color,box-shadow] duration-fast',
              invalid ? 'border-red-400/70' : focused && i === active ? 'border-accent shadow-[0_0_0_3px_rgb(var(--mentor)/0.22)]' : value[i] ? 'border-ink-500/60' : 'border-line-strong',
            )}
          >
            {value[i] ?? (focused && i === active ? <span className="h-5 w-px animate-pulse bg-accent" /> : '')}
          </span>
        ))}
      </div>
      <input
        id={id}
        value={value}
        onChange={(e) => {
          const v = e.target.value.replace(/\D/g, '').slice(0, 6);
          onChange(v);
          if (v.length === 6 && v !== value) onComplete?.(v);
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        maxLength={6}
        required
        disabled={disabled}
        autoFocus={autoFocus}
        aria-invalid={invalid || undefined}
        className="absolute inset-0 w-full cursor-text bg-transparent text-transparent caret-transparent outline-none selection:bg-transparent disabled:cursor-wait"
      />
    </div>
  );
}

export async function verifiedFactor(): Promise<Factor | null> {
  const { data } = await createClient().auth.mfa.listFactors();
  return (data?.totp ?? []).find((f) => f.status === 'verified') ?? null;
}

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = useCallback(async (what: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied((c) => (c === what ? null : c)), 2000);
    } catch {
      // The text stays selectable for copying by hand.
    }
  }, []);
  return { copied, copy };
}

// ── After the password: the code ──

export function TwoStepPage() {
  const tr = useT();
  const router = useRouter();
  const [factor, setFactor] = useState<Factor | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [backup, setBackup] = useState(false);
  const [backupCode, setBackupCode] = useState('');
  const next = () => safeNext(new URLSearchParams(window.location.search).get('next'));

  useEffect(() => {
    void (async () => {
      const auth = createClient().auth;
      const { data: level } = await auth.mfa.getAuthenticatorAssuranceLevel();
      const f = await verifiedFactor();
      // Already done, or nothing to do: go on.
      if (level?.currentLevel === 'aal2' || !f) {
        router.replace(next());
        return;
      }
      setFactor(f);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function verify(value: string) {
    if (!factor || value.length !== 6 || busy) return;
    setBusy(true);
    setError(null);
    const { error: err } = await createClient().auth.mfa.challengeAndVerify({ factorId: factor.id, code: value });
    setBusy(false);
    if (err) {
      setError(BAD_CODE);
      setCode('');
      return;
    }
    closeSocket(); // the socket reconnects with the new token
    router.replace(next());
    router.refresh();
  }

  async function submitBackup(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await securityApi.recover(backupCode);
      // Two-step sign-in is off now: a fresh token without it, then set it up again.
      await createClient().auth.refreshSession();
      closeSocket();
      router.replace('/security?recovered=1');
      router.refresh();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  async function signOut() {
    await forgetPushOnThisDevice();
    await createClient().auth.signOut({ scope: 'local' });
    closeSocket();
    router.replace('/login');
    router.refresh();
  }

  return (
    <AuthShell
      icon={backup ? <KeyRound /> : <ShieldCheck />}
      title={backup ? tr('Use a backup code') : tr('Enter your code')}
      subtitle={backup ? tr('Type one of the backup codes you saved when you set up two-step sign-in. It turns two-step sign-in off, so you can set it up again on a new phone.') : tr('Open your authenticator app and type the 6-digit code for CodeDuet.')}
      footer={
        <>
          {tr('No phone and no backup codes? Ask a CodeDuet admin to turn two-step sign-in off for your account.')}{' '}
          <button type="button" onClick={() => void signOut()} className="font-medium text-accent underline-offset-4 hover:underline">
            {tr('Sign out')}
          </button>
        </>
      }
    >
      {!factor ? (
        <div className="flex flex-col gap-3" role="status" aria-label={tr('Loading…')}>
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-12 w-full max-w-[19rem]" />
          <Skeleton className="h-11 w-full" />
        </div>
      ) : backup ? (
        <form onSubmit={submitBackup} className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <label htmlFor="backup-code" className="text-[13px] font-medium text-ink-100">
              {tr('Backup code')}
            </label>
            <Input id="backup-code" value={backupCode} onChange={(e) => setBackupCode(e.target.value)} placeholder="abcde-fghjk" autoComplete="off" spellCheck={false} autoFocus required className="font-mono" />
          </div>
          <FormError message={error && tr(error)} />
          <SubmitButton busy={busy}>{tr('Use backup code')}</SubmitButton>
          <button
            type="button"
            onClick={() => {
              setBackup(false);
              setError(null);
            }}
            className="self-center text-sm font-medium text-accent underline-offset-4 hover:underline"
          >
            {tr('Use the code from my app')}
          </button>
        </form>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void verify(code);
          }}
          className="flex flex-col gap-5"
        >
          <div className="flex flex-col gap-2">
            <label htmlFor="mfa-code" className="text-[13px] font-medium text-ink-100">
              {tr('6-digit code')}
            </label>
            <CodeInput
              id="mfa-code"
              value={code}
              onChange={(v) => {
                setCode(v);
                if (error) setError(null);
              }}
              onComplete={(v) => void verify(v)}
              invalid={Boolean(error)}
              autoFocus
            />
            <p className="text-xs text-ink-500">{tr('The code changes every 30 seconds. It is sent as soon as all six digits are in.')}</p>
          </div>
          <FormError message={error && tr(error)} />
          <SubmitButton busy={busy}>{tr('Continue')}</SubmitButton>
          <button
            type="button"
            onClick={() => {
              setBackup(true);
              setError(null);
            }}
            className="self-center text-sm font-medium text-accent underline-offset-4 hover:underline"
          >
            {tr('Lost your phone? Use a backup code')}
          </button>
        </form>
      )}
    </AuthShell>
  );
}

// ── Backup codes: shown once ──

function BackupCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const tr = useT();
  const { copied, copy } = useCopy();
  const [saved, setSaved] = useState(false);
  const text = `${tr('CodeDuet backup codes')}\n${tr('Each code works once. Keep them somewhere safe, away from your phone.')}\n\n${codes.join('\n')}\n`;
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'codeduet-backup-codes.txt' });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-ink-300">{tr('If you lose your phone, one of these signs you in instead of the app code (it then turns two-step sign-in off, so you can set it up again). Each works once. They are shown only now.')}</p>
      <ol aria-label={tr('Backup codes')} className="grid grid-cols-2 gap-2 rounded-xl border border-line bg-ink-950/60 p-4 font-mono text-sm text-ink-100 sm:max-w-md">
        {codes.map((c) => (
          <li key={c} className="select-all tracking-wider">
            {c}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" onClick={download}>
          <Download aria-hidden />
          {tr('Download')}
        </Button>
        <Button variant="secondary" size="sm" onClick={() => void copy('codes', codes.join('\n'))}>
          {copied === 'codes' ? <Check aria-hidden /> : <Copy aria-hidden />}
          {copied === 'codes' ? tr('Copied') : tr('Copy')}
        </Button>
      </div>
      <Checkbox label={tr('I’ve saved these')} checked={saved} onCheckedChange={(v) => setSaved(v === true)} />
      <Button className="self-start" disabled={!saved} onClick={onDone}>
        {tr('Done')}
      </Button>
    </div>
  );
}

// ── Settings: status, sign-ins, set up and turn off ──

type Setup = { id: string; qr: string; secret: string };
type Step = 0 | 1 | 2;

function SignInRow({ ua, at, twoStep, current }: { ua: string | null; at: string; twoStep?: boolean; current?: boolean }) {
  const tr = useT();
  const Icon = isPhone(ua) ? Smartphone : Laptop;
  return (
    <li className="flex items-center gap-3 py-2.5">
      <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-ink-900 text-ink-300">
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-ink-100">{deviceName(ua) ?? tr('Unknown device')}</span>
        <span className="block text-xs text-ink-500">{formatWhen(at)}</span>
      </span>
      {current && <Badge tone="accent">{tr('This device')}</Badge>}
      {twoStep && (
        <Badge tone="success" icon={ShieldCheck}>
          {tr('With code')}
        </Badge>
      )}
    </li>
  );
}

export function SecurityPage() {
  const tr = useT();
  const { copied, copy } = useCopy();
  const [state, setState] = useState<'loading' | 'guest' | 'off' | 'on'>('loading');
  const [factor, setFactor] = useState<Factor | null>(null);
  const [lastSignIn, setLastSignIn] = useState<string | null>(null);
  const [status, setStatus] = useState<SecurityStatus | null>(null);
  const [admin, setAdmin] = useState(false);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [step, setStep] = useState<Step>(0);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [codesMissing, setCodesMissing] = useState(false);
  const [code, setCode] = useState('');
  const [confirm, setConfirm] = useState<'off' | 'codes' | null>(null);
  const [recovered, setRecovered] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [ua, setUa] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data } = await createClient().auth.getUser();
    setLastSignIn(data.user?.last_sign_in_at ?? null);
    if (data.user?.is_anonymous) {
      setState('guest');
      return;
    }
    const f = await verifiedFactor();
    setFactor(f);
    setState(f ? 'on' : 'off');
    securityApi.status().then(setStatus, () => setStatus({ backupCodesLeft: null, signIns: null }));
  }, []);

  async function start() {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const mfa = createClient().auth.mfa;
      // A setup left half done earlier is thrown away first (its name would clash).
      const { data: list } = await mfa.listFactors();
      for (const f of list?.all ?? []) if (f.factor_type === 'totp' && f.status !== 'verified') await mfa.unenroll({ factorId: f.id });
      const { data, error: err } = await mfa.enroll({ factorType: 'totp', friendlyName: 'Authenticator app', issuer: 'CodeDuet' });
      if (err || !data) throw new Error(err?.message || 'Could not start the setup');
      const qr = data.totp.qr_code.startsWith('data:') ? data.totp.qr_code : `data:image/svg+xml;utf8,${encodeURIComponent(data.totp.qr_code)}`;
      setSetup({ id: data.id, qr, secret: data.totp.secret });
      setStep(0);
      setCode('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    setUa(navigator.userAgent);
    const q = new URLSearchParams(window.location.search);
    setRecovered(q.has('recovered'));
    trustApi.adminState().then(
      (s) => setAdmin(s.admin),
      () => {},
    );
    void load().then(() => {
      // From the admin screen or after a backup code: straight into the setup.
      if (q.has('setup') || q.has('recovered')) void verifiedFactor().then((f) => (f ? null : start()));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The code from the app turns it on; then the backup codes (if this server keeps them).
  async function finish(value: string) {
    if (!setup || value.length !== 6 || busy) return;
    setBusy(true);
    setError(null);
    const { error: err } = await createClient().auth.mfa.challengeAndVerify({ factorId: setup.id, code: value });
    if (err) {
      setBusy(false);
      setError(BAD_CODE);
      setCode('');
      return;
    }
    closeSocket();
    try {
      setCodes((await securityApi.newCodes()).codes);
      setCodesMissing(false);
    } catch {
      setCodes(null);
      setCodesMissing(true);
    }
    setBusy(false);
    setStep(2);
    setRecovered(false);
  }

  async function done() {
    setSetup(null);
    setCodes(null);
    setCodesMissing(false);
    setStep(0);
    setNote('Two-step sign-in is on. Next time you sign in, CodeDuet will ask for a code from the app.');
    await load();
  }

  async function cancel() {
    if (setup && step < 2) await createClient().auth.mfa.unenroll({ factorId: setup.id });
    setSetup(null);
    setStep(0);
    setError(null);
  }

  async function turnOff() {
    if (!factor) return;
    setBusy(true);
    setError(null);
    const auth = createClient().auth;
    const { error: err } = await auth.mfa.unenroll({ factorId: factor.id });
    setBusy(false);
    setConfirm(null);
    if (err) {
      setError(/aal2|assurance/i.test(err.message) ? 'Sign in again with your code, then turn it off.' : err.message);
      return;
    }
    await auth.refreshSession();
    await securityApi.clearCodes().catch(() => {});
    setNote('Two-step sign-in is off.');
    await load();
  }

  async function newCodes() {
    setBusy(true);
    setError(null);
    setConfirm(null);
    try {
      setCodes((await securityApi.newCodes()).codes);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const latest = status?.signIns?.[0];
  const steps = [tr('Scan the QR code'), tr('Enter the code'), tr('Save backup codes')];
  return (
    <PageShell>
      <PageHeader eyebrow={tr('Account')} title={tr('Security')} description={tr('Two-step sign-in: after your password, CodeDuet also asks for a code from an authenticator app on your phone (such as Google Authenticator, Microsoft Authenticator, Aegis or 2FAS). Admins must use it.')} />

      {recovered && state === 'off' && (
        <div role="status" className="flex items-start gap-3 rounded-xl border border-amber-300/30 bg-amber-300/5 px-4 py-3 text-sm text-ink-100">
          <ShieldOff aria-hidden className="mt-0.5 size-4 shrink-0 text-amber-300" />
          {tr('You signed in with a backup code, so two-step sign-in is off now. Set it up again below, on your new phone.')}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="fill-col flex flex-col gap-4">
          {/* The security card: status, last sign-in, backup codes, the admin rule. */}
          <Card className="flex flex-col gap-4 p-5" aria-labelledby="two-step-h">
            <div className="flex items-start gap-3">
              <span aria-hidden className={cn('grid size-11 shrink-0 place-items-center rounded-xl border', state === 'on' ? 'border-success/30 bg-success/10 text-success' : 'border-line bg-ink-900 text-ink-300')}>
                {state === 'on' ? <ShieldCheck className="size-5" /> : <ShieldAlert className="size-5" />}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 id="two-step-h" className="text-lg font-semibold text-ink-100">
                    {tr('Two-step sign-in')}
                  </h2>
                  {state === 'on' && <Badge tone="success">{tr('On')}</Badge>}
                  {state === 'off' && <Badge tone="warning">{tr('Off')}</Badge>}
                </div>
                {state === 'loading' && (
                  <p role="status" className="text-sm text-ink-300">
                    {tr('Loading…')}
                  </p>
                )}
                {state === 'guest' && <p className="text-sm text-ink-300">{tr('Guests cannot use two-step sign-in. Save your account with an email and password first.')}</p>}
                {state === 'on' && <p className="text-sm text-ink-300">{tr('Each sign-in asks for a code from your authenticator app.')}</p>}
                {state === 'off' && <p className="text-sm text-ink-300">{tr('Off. Your password alone signs you in.')}</p>}
              </div>
            </div>

            {(state === 'on' || state === 'off') && (
              <dl className="grid gap-3 border-t border-line pt-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-ink-500">{tr('Last sign-in')}</dt>
                  <dd className="text-ink-100">{latest ? `${formatWhen(latest.signedInAt)} · ${deviceName(latest.userAgent) ?? tr('Unknown device')}` : lastSignIn ? formatWhen(lastSignIn) : '—'}</dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-500">{tr('This device')}</dt>
                  <dd className="text-ink-100">{deviceName(ua) ?? '—'}</dd>
                </div>
                {state === 'on' && status?.backupCodesLeft != null && (
                  <div>
                    <dt className="text-xs text-ink-500">{tr('Backup codes')}</dt>
                    <dd className={cn(status.backupCodesLeft <= 2 ? 'text-amber-300' : 'text-ink-100')}>{tr('{0} of {1} left', status.backupCodesLeft, 10)}</dd>
                  </div>
                )}
              </dl>
            )}

            <p className={cn('flex items-start gap-2 rounded-lg px-3 py-2 text-xs', admin && state !== 'on' ? 'border border-amber-300/30 bg-amber-300/5 text-ink-100' : 'bg-ink-900 text-ink-300')}>
              <ShieldAlert aria-hidden className="mt-px size-3.5 shrink-0" />
              {admin ? tr('Required for admins: the admin tools stay locked until it is on.') : tr('Required for admins.')}
            </p>

            {state === 'on' && !codes && (
              <div className="flex flex-wrap gap-2">
                {confirm === 'off' ? (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span>{tr('Turn it off? Anyone with your password could then sign in.')}</span>
                    <Button variant="danger" size="sm" loading={busy} onClick={() => void turnOff()}>
                      {tr('Yes, turn it off')}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setConfirm(null)}>
                      {tr('Cancel')}
                    </Button>
                  </div>
                ) : confirm === 'codes' ? (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span>{tr('Make new backup codes? The old ones stop working.')}</span>
                    <Button size="sm" loading={busy} onClick={() => void newCodes()}>
                      {tr('Make new codes')}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setConfirm(null)}>
                      {tr('Cancel')}
                    </Button>
                  </div>
                ) : (
                  <>
                    {status?.backupCodesLeft != null && (
                      <Button variant="secondary" size="sm" onClick={() => setConfirm('codes')}>
                        <KeyRound aria-hidden />
                        {tr('New backup codes')}
                      </Button>
                    )}
                    <Button variant="secondary" size="sm" onClick={() => setConfirm('off')}>
                      {tr('Turn off two-step sign-in')}
                    </Button>
                  </>
                )}
              </div>
            )}
            {state === 'on' && codes && !setup && <BackupCodes codes={codes} onDone={() => void done()} />}
            {state === 'off' && !setup && (
              <Button className="self-start" loading={busy} onClick={() => void start()}>
                <ShieldCheck aria-hidden />
                {tr('Set up two-step sign-in')}
              </Button>
            )}
            <FormError message={!setup ? error && tr(error) : null} />
            <p role="status" className="text-sm text-success empty:-mt-4">
              {note && tr(note)}
            </p>
          </Card>

          {/* The 3-step setup. */}
          {setup && (
            <Card className="flex flex-col gap-5 p-5" aria-labelledby="setup-h">
              <h2 id="setup-h" className="text-base font-semibold text-ink-100">
                {tr('Set up two-step sign-in')}
              </h2>
              <Stepper steps={steps} current={step} />
              <p className="sr-only" aria-live="polite">
                {tr('Step {0} of {1}: {2}', step + 1, 3, steps[step])}
              </p>
              {step === 0 && (
                <div className="flex flex-col gap-4">
                  <p className="text-sm text-ink-300">{tr('1. In your authenticator app, add an account and scan this QR code.')}</p>
                  <div className="flex flex-wrap items-start gap-5">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={setup.qr} alt={tr('QR code to add CodeDuet to your authenticator app')} width={180} height={180} className="rounded-xl bg-white p-2" />
                    <div className="flex min-w-0 flex-1 flex-col gap-2 text-sm">
                      <p className="text-ink-300">{tr('Cannot scan? Type this key instead:')}</p>
                      <code className="select-all break-all rounded-lg border border-line bg-ink-950/60 px-3 py-2 font-mono text-xs tracking-wider text-ink-100">{setup.secret}</code>
                      <Button variant="secondary" size="sm" className="self-start" onClick={() => void copy('key', setup.secret)}>
                        {copied === 'key' ? <Check aria-hidden /> : <Copy aria-hidden />}
                        {copied === 'key' ? tr('Copied') : tr('Copy the key')}
                      </Button>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button onClick={() => setStep(1)}>{tr('Next')}</Button>
                    <Button variant="ghost" onClick={() => void cancel()}>
                      {tr('Cancel')}
                    </Button>
                  </div>
                </div>
              )}
              {step === 1 && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void finish(code);
                  }}
                  className="flex flex-col gap-4"
                >
                  <label htmlFor="setup-code" className="text-sm text-ink-300">
                    {tr('2. Type the 6-digit code the app shows:')}
                  </label>
                  <CodeInput
                    id="setup-code"
                    value={code}
                    onChange={(v) => {
                      setCode(v);
                      if (error) setError(null);
                    }}
                    onComplete={(v) => void finish(v)}
                    invalid={Boolean(error)}
                    disabled={busy}
                    autoFocus
                  />
                  <FormError message={error && tr(error)} />
                  <div className="flex gap-2">
                    <Button type="submit" loading={busy} disabled={code.length !== 6}>
                      {tr('Turn on')}
                    </Button>
                    <Button type="button" variant="ghost" onClick={() => setStep(0)}>
                      {tr('Back')}
                    </Button>
                  </div>
                </form>
              )}
              {step === 2 &&
                (codes ? (
                  <BackupCodes codes={codes} onDone={() => void done()} />
                ) : (
                  <div className="flex flex-col gap-4">
                    <p className="text-sm text-ink-300">{codesMissing ? tr('Two-step sign-in is on. Backup codes are not set up on this server yet, so keep your phone safe: without it, a CodeDuet admin has to turn two-step sign-in off for you.') : tr('Loading…')}</p>
                    <Button className="self-start" onClick={() => void done()}>
                      {tr('Done')}
                    </Button>
                  </div>
                ))}
            </Card>
          )}
        </div>

        {/* Recent sign-ins, from Supabase Auth (when this server can read them). */}
        <Card className="flex flex-col p-5" aria-labelledby="signins-h">
          <h2 id="signins-h" className="text-base font-semibold text-ink-100">
            {tr('Recent sign-ins')}
          </h2>
          {status === null ? (
            <div className="mt-3 flex flex-col gap-3" aria-hidden>
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
            </div>
          ) : status.signIns && status.signIns.length > 0 ? (
            <ul className="mt-1 divide-y divide-line">
              {status.signIns.map((s, i) => (
                <SignInRow key={`${s.signedInAt}-${i}`} ua={s.userAgent} at={s.signedInAt} twoStep={s.twoStep} current={i === 0 && s.userAgent === ua} />
              ))}
            </ul>
          ) : (
            <>
              <ul className="mt-1">{lastSignIn && <SignInRow ua={ua} at={lastSignIn} current />}</ul>
              <p className="mt-2 text-xs text-ink-500">{tr('Only this sign-in is shown here: this server cannot list the others yet.')}</p>
            </>
          )}
          <p className="mt-3 text-xs text-ink-500">{tr('Something you do not recognise? Change your password, then turn on two-step sign-in.')}</p>
        </Card>
      </div>
      <EmptyState
        kind="shield"
        title={tr('A password only CodeDuet knows')}
        body={tr('Use one you do not use anywhere else. If another site leaks it, nobody can try it here.')}
        action={
          <Button asChild variant="secondary">
            <Link href="/reset-password">{tr('Change password')}</Link>
          </Button>
        }
      />
    </PageShell>
  );
}

// ── Admins without two-step sign-in: a friendly stop, not an error ──

export function AdminTwoStepRequired() {
  const tr = useT();
  return (
    <Card className="mx-auto flex w-full max-w-xl flex-col items-center gap-4 px-6 py-10 text-center">
      <span aria-hidden className="grid size-14 place-items-center rounded-2xl border border-accent/30 bg-accent/10 text-accent">
        <ShieldCheck className="size-7" />
      </span>
      <div>
        <h2 className="text-xl font-semibold text-ink-100">{tr('Admin tools need two-step sign-in')}</h2>
        <p className="mt-1 text-sm text-ink-300">{tr('They can suspend accounts and read reports, so they are kept behind a code from your phone as well as your password. It takes about two minutes.')}</p>
      </div>
      <ol className="flex w-full max-w-sm flex-col gap-2 text-left text-sm">
        {[tr('Set up two-step sign-in with an authenticator app.'), tr('Save your backup codes.'), tr('Sign out, and sign in again with the code.')].map((s, i) => (
          <li key={s} className="flex items-start gap-3 rounded-xl border border-line bg-ink-950/40 px-3 py-2.5">
            <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full border border-accent/40 text-xs font-semibold text-accent">
              {i + 1}
            </span>
            <span className="text-ink-100">{s}</span>
          </li>
        ))}
      </ol>
      <Button asChild>
        <Link href="/security?setup=1">{tr('Set up two-step sign-in')}</Link>
      </Button>
    </Card>
  );
}

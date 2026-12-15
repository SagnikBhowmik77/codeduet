'use client';

import { LogIn, UserRound } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { AuthShell, FormError, looksLikeEmail, SubmitButton } from '@/components/AuthShell';
import { Button } from '@/components/ui/Button';
import { Field, Input, PasswordInput } from '@/components/ui/Field';
import { createClient } from '@/lib/supabase/client';
import { useT } from '@/lib/i18n';

export default function LoginPage() {
  const tr = useT();
  return (
    <AuthShell
      icon={<LogIn />}
      title={tr('Welcome back')}
      subtitle={tr('Log in to your CodeDuet account.')}
      footer={
        <>
          {tr('New to CodeDuet?')}{' '}
          <Link href="/signup" className="font-medium text-accent underline-offset-4 hover:underline">
            {tr('Create an account')}
          </Link>
        </>
      }
    >
      <Suspense>
        <LoginForm />
      </Suspense>
    </AuthShell>
  );
}

// Only same-site paths are allowed as the place to go after logging in.
function safeNext(value: string | null) {
  return value && value.startsWith('/') && !value.startsWith('//') ? value : '/dashboard';
}

function LoginForm() {
  const tr = useT();
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  // Field errors show once a field has been left (or the form sent), never while typing.
  const [touched, setTouched] = useState({ email: false, password: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(params.get('error'));

  const emailError = touched.email ? (!email.trim() ? tr('Enter your email.') : !looksLikeEmail(email) ? tr('Enter an email like name@example.com.') : null) : null;
  const passwordError = touched.password && !password ? tr('Enter your password.') : null;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setTouched({ email: true, password: true });
    if (!looksLikeEmail(email) || !password) return;
    setError(null);
    setBusy(true);
    const { error } = await createClient().auth.signInWithPassword({ email: email.trim(), password });
    if (error) {
      setBusy(false);
      setError(
        /not confirmed/i.test(error.message)
          ? 'Please confirm your email first. Open the link we sent you.'
          : /invalid login/i.test(error.message)
            ? 'Wrong email or password.'
            : error.message,
      );
      return;
    }
    // Step 9Q: an account with an authenticator app asks for its code next.
    const { data: level } = await createClient().auth.mfa.getAuthenticatorAssuranceLevel();
    if (level?.nextLevel === 'aal2' && level.currentLevel !== 'aal2') {
      router.replace(`/mfa?next=${encodeURIComponent(safeNext(params.get('next')))}`);
      return;
    }
    router.replace(safeNext(params.get('next')));
    router.refresh();
  }

  const invite = safeNext(params.get('next')).startsWith('/s/');
  return (
    <div className="flex flex-col gap-6">
      <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
        <Field label={tr('Email')} error={emailError}>
          <Input name="email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} onBlur={() => setTouched((s) => ({ ...s, email: true }))} required />
        </Field>
        <div className="flex flex-col gap-2">
          <Field label={tr('Password')} error={passwordError}>
            <PasswordInput name="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} onBlur={() => setTouched((s) => ({ ...s, password: true }))} required />
          </Field>
          <Link href={email && looksLikeEmail(email) ? `/forgot-password?email=${encodeURIComponent(email.trim())}` : '/forgot-password'} className="self-end text-[13px] text-ink-300 underline-offset-4 transition-colors duration-fast hover:text-ink-100 hover:underline">
            {tr('Forgot password?')}
          </Link>
        </div>
        <FormError message={error} />
        <SubmitButton busy={busy}>{tr('Log in')}</SubmitButton>
      </form>
      {invite && <GuestJoin next={safeNext(params.get('next'))} />}
    </div>
  );
}

// Opening an invite link while signed out: join with just a name (a Supabase anonymous sign-in).
// The guest is a student; they can save the account with an email and password later.
function GuestJoin({ next }: { next: string }) {
  const tr = useT();
  const router = useRouter();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function join(e: React.FormEvent) {
    e.preventDefault();
    const fullName = name.trim();
    if (!fullName) return;
    setBusy(true);
    setError(null);
    const { error } = await createClient().auth.signInAnonymously({ options: { data: { full_name: fullName.slice(0, 80) } } });
    if (error) {
      setBusy(false);
      setError(/anonymous/i.test(error.message) ? 'Guest joining is not switched on for this site yet. Log in or create an account instead.' : error.message);
      return;
    }
    router.replace(next);
    router.refresh();
  }

  return (
    <section aria-labelledby="guest-h" className="flex flex-col gap-3">
      <div className="flex items-center gap-3 text-xs text-ink-500" aria-hidden="true">
        <span className="h-px flex-1 bg-line" />
        {tr('or')}
        <span className="h-px flex-1 bg-line" />
      </div>
      <div className="rounded-xl border border-student/25 bg-student/[0.06] p-4">
        <h2 id="guest-h" className="flex items-center gap-2 text-sm font-medium text-ink-100">
          <UserRound aria-hidden="true" className="size-4 text-student" />
          {tr('Joining a session?')}
        </h2>
        <p className="mt-1 text-[13px] leading-relaxed text-ink-300">{tr('Come in as a guest with just your name. You can save an account later.')}</p>
        <form onSubmit={join} className="mt-3 flex gap-2">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder={tr('Your name')} aria-label={tr('Your name, to join as a guest')} autoComplete="name" className="min-w-0 flex-1" />
          <Button type="submit" variant="secondary" loading={busy} disabled={!name.trim()}>
            {tr('Join as a guest')}
          </Button>
        </form>
        {error && (
          <div className="mt-3">
            <FormError message={error} />
          </div>
        )}
      </div>
    </section>
  );
}

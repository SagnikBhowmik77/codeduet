'use client';

import { KeyRound, MailCheck } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { AuthShell, FormError, looksLikeEmail, SubmitButton } from '@/components/AuthShell';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Field';
import { createClient } from '@/lib/supabase/client';
import { useT } from '@/lib/i18n';

// Forgot password (redesign, phase 2): Supabase emails a one-time link. It lands on
// /auth/callback, which signs the person in for this one purpose and sends them to /reset-password.

export default function ForgotPasswordPage() {
  return (
    <Suspense>
      <ForgotPassword />
    </Suspense>
  );
}

function ForgotPassword() {
  const tr = useT();
  const params = useSearchParams();
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const emailError = touched ? (!email.trim() ? tr('Enter your email.') : !looksLikeEmail(email) ? tr('Enter an email like name@example.com.') : null) : null;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!looksLikeEmail(email)) return;
    setBusy(true);
    setError(null);
    const { error } = await createClient().auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/auth/callback?next=/reset-password`,
    });
    setBusy(false);
    if (error) {
      setError(/rate limit|security purposes/i.test(error.message) ? 'Too many reset emails were sent just now. Please wait a minute and try again.' : error.message);
      return;
    }
    // The same answer whether or not the address has an account, so this page cannot be used to find out.
    setSentTo(email.trim());
  }

  const back = (
    <Link href="/login" className="font-medium text-accent underline-offset-4 hover:underline">
      {tr('Back to log in')}
    </Link>
  );

  if (sentTo) {
    return (
      <AuthShell icon={<MailCheck />} title={tr('Check your email')} subtitle={tr('If {0} has a CodeDuet account, a link to choose a new password is on its way.', sentTo)} footer={back}>
        <div className="flex flex-col gap-4">
          <p className="text-sm leading-relaxed text-ink-300">{tr('The link works once and expires after an hour. It can take a minute to arrive; check spam too.')}</p>
          <Button type="button" variant="secondary" onClick={() => setSentTo(null)} className="self-start">
            {tr('Send it again')}
          </Button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell icon={<KeyRound />} title={tr('Forgot your password?')} subtitle={tr("Enter your account's email and we'll send you a link to choose a new one.")} footer={back}>
      <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
        <Field label={tr('Email')} error={emailError}>
          <Input name="email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} onBlur={() => setTouched(true)} required autoFocus />
        </Field>
        <FormError message={error} />
        <SubmitButton busy={busy}>{tr('Send reset link')}</SubmitButton>
      </form>
    </AuthShell>
  );
}

'use client';

import { CheckCircle2, KeyRound, LinkIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { AuthShell, FormError, SubmitButton } from '@/components/AuthShell';
import { Button } from '@/components/ui/Button';
import { Field, PasswordInput } from '@/components/ui/Field';
import { Skeleton } from '@/components/ui/Data';
import { createClient } from '@/lib/supabase/client';
import { closeSocket } from '@/lib/socket';
import { useT } from '@/lib/i18n';

// Choose a new password (redesign, phase 2). The reset email's link signed the person in through
// /auth/callback; without that session (link expired, or the page opened directly) there is
// nothing to change, so the page says so and offers a new link.

export default function ResetPasswordPage() {
  const tr = useT();
  const router = useRouter();
  const [state, setState] = useState<'loading' | 'ready' | 'expired' | 'done'>('loading');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [touched, setTouched] = useState({ password: false, confirm: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void createClient()
      .auth.getUser()
      .then(({ data }) => {
        if (alive) setState(data.user && !data.user.is_anonymous ? 'ready' : 'expired');
      });
    return () => {
      alive = false;
    };
  }, []);

  const passwordError = touched.password && password.length < 8 ? tr('Use at least 8 characters for your password.') : null;
  const confirmError = touched.confirm && confirm !== password ? tr('The two passwords do not match.') : null;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setTouched({ password: true, confirm: true });
    if (password.length < 8 || confirm !== password) return;
    setBusy(true);
    setError(null);
    const { error } = await createClient().auth.updateUser({ password });
    setBusy(false);
    if (error) {
      setError(
        /different from the old|same_password/i.test(error.message)
          ? 'Choose a password different from your old one.'
          : /aal2|assurance/i.test(error.message)
            ? 'Your account uses two-step sign-in. Enter your code first, then choose the new password.'
            : /weak|pwned|leaked/i.test(error.message)
              ? 'That password is too easy to guess, or has appeared in a data leak. Choose another.'
              : error.message,
      );
      return;
    }
    closeSocket();
    setState('done');
  }

  if (state === 'loading') {
    return (
      <AuthShell icon={<KeyRound />} title={tr('Choose a new password')} subtitle={tr('Checking your reset link…')}>
        <div className="flex flex-col gap-3" role="status" aria-label={tr('Loading…')}>
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-11 w-full" />
        </div>
      </AuthShell>
    );
  }

  if (state === 'expired') {
    return (
      <AuthShell icon={<LinkIcon />} title={tr('This link has expired')} subtitle={tr('Reset links work once and only for an hour. Ask for a new one and use the newest email.')}>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href="/forgot-password">{tr('Send a new link')}</Link>
          </Button>
          <Button asChild variant="ghost">
            <Link href="/login">{tr('Back to log in')}</Link>
          </Button>
        </div>
      </AuthShell>
    );
  }

  if (state === 'done') {
    return (
      <AuthShell icon={<CheckCircle2 />} title={tr('Password changed')} subtitle={tr('Use your new password the next time you log in.')}>
        <Button
          type="button"
          size="lg"
          className="w-full"
          onClick={() => {
            router.replace('/dashboard');
            router.refresh();
          }}
        >
          {tr('Go to your dashboard')}
        </Button>
      </AuthShell>
    );
  }

  const needsCode = error?.startsWith('Your account uses two-step');
  return (
    <AuthShell icon={<KeyRound />} title={tr('Choose a new password')} subtitle={tr('Pick something you have not used here before.')}>
      <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
        <Field label={tr('New password')} hint={tr('At least 8 characters')} error={passwordError}>
          <PasswordInput name="password" autoComplete="new-password" meter value={password} onChange={(e) => setPassword(e.target.value)} onBlur={() => setTouched((s) => ({ ...s, password: true }))} required autoFocus />
        </Field>
        <Field label={tr('Type it again')} error={confirmError}>
          <PasswordInput name="confirm" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} onBlur={() => setTouched((s) => ({ ...s, confirm: true }))} required />
        </Field>
        <FormError message={error} />
        {needsCode && (
          <Button asChild variant="secondary">
            <Link href="/mfa?next=/reset-password">{tr('Enter my code')}</Link>
          </Button>
        )}
        <SubmitButton busy={busy}>{tr('Save new password')}</SubmitButton>
      </form>
    </AuthShell>
  );
}

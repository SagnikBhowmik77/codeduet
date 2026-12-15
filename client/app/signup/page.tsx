'use client';

import { Check, GraduationCap, MailCheck, Presentation, UserPlus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AuthShell, FormError, looksLikeEmail, SubmitButton } from '@/components/AuthShell';
import { Button } from '@/components/ui/Button';
import { Field, Input, PasswordInput } from '@/components/ui/Field';
import { createClient } from '@/lib/supabase/client';
import type { Role } from '@/lib/api';
import { useT } from '@/lib/i18n';

const roles = [
  { value: 'student' as Role, title: 'Student', body: 'I join sessions to learn and get help.', icon: GraduationCap },
  { value: 'mentor' as Role, title: 'Mentor', body: 'I run sessions and guide students through code.', icon: Presentation },
];

export default function SignupPage() {
  const tr = useT();
  const router = useRouter();
  // Controlled inputs: nothing typed is lost when a submit fails.
  const [role, setRole] = useState<Role>('student');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  // Field errors show once a field has been left (or the form sent), never while typing.
  const [touched, setTouched] = useState({ name: false, email: false, password: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const nameError = touched.name && !fullName.trim() ? tr('Enter your name.') : null;
  const emailError = touched.email ? (!email.trim() ? tr('Enter your email.') : !looksLikeEmail(email) ? tr('Enter an email like name@example.com.') : null) : null;
  const passwordError = touched.password && password.length < 8 ? tr('Use at least 8 characters for your password.') : null;
  const leave = (field: keyof typeof touched) => () => setTouched((s) => ({ ...s, [field]: true }));

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setTouched({ name: true, email: true, password: true });
    if (!fullName.trim() || !looksLikeEmail(email) || password.length < 8) return;
    setError(null);
    setBusy(true);
    const { data, error } = await createClient().auth.signUp({
      email: email.trim(),
      password,
      options: {
        // Read by the database trigger that creates the profile (role is fixed from here on).
        data: { role, full_name: fullName.trim() },
        emailRedirectTo: `${window.location.origin}/auth/callback?next=/welcome`,
      },
    });
    setBusy(false);
    if (error) return setError(friendly(error.message));
    if (data.session) {
      router.replace('/welcome');
      router.refresh();
    } else {
      // Email confirmation is on: Supabase sent a link.
      setSentTo(email.trim());
    }
  }

  if (sentTo) {
    return (
      <AuthShell icon={<MailCheck />} title={tr('Check your email')} subtitle={tr('We sent a confirmation link to {0}.', sentTo)}>
        <div className="flex flex-col gap-5">
          <p className="text-sm leading-relaxed text-ink-300">{tr('Open the link to finish creating your account. It can take a minute to arrive; check spam too.')}</p>
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link href="/login">{tr('Back to log in')}</Link>
            </Button>
            <Button type="button" variant="ghost" onClick={() => setSentTo(null)}>
              {tr('Use a different email')}
            </Button>
          </div>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      icon={<UserPlus />}
      title={tr('Create your account')}
      subtitle={tr("Pick your role. It can't be changed later.")}
      footer={
        <>
          {tr('Already have an account?')}{' '}
          <Link href="/login" className="font-medium text-accent underline-offset-4 hover:underline">
            {tr('Log in')}
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
        <fieldset className="grid grid-cols-2 gap-3">
          <legend className="mb-2 text-[13px] font-medium text-ink-100">{tr('I am a…')}</legend>
          {roles.map((r) => {
            const active = role === r.value;
            const tone = r.value === 'mentor' ? 'text-mentor' : 'text-student';
            const ring = r.value === 'mentor' ? 'border-mentor/70 bg-mentor/10 shadow-[0_0_0_3px_rgb(var(--mentor)/0.15)]' : 'border-student/70 bg-student/10 shadow-[0_0_0_3px_rgb(var(--student)/0.15)]';
            return (
              <label key={r.value} className={`relative flex cursor-pointer flex-col gap-2 rounded-xl border p-3.5 transition-[border-color,background-color,box-shadow] duration-fast has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent ${active ? ring : 'border-line-strong bg-ink-950/40 hover:border-ink-500/60'}`}>
                <input type="radio" name="role" value={r.value} checked={active} onChange={() => setRole(r.value)} className="sr-only" />
                <span className="flex items-center justify-between">
                  <r.icon aria-hidden="true" className={`size-5 ${active ? tone : 'text-ink-500'}`} />
                  <span aria-hidden="true" className={`grid size-4 place-items-center rounded-full border transition-colors duration-fast ${active ? `${r.value === 'mentor' ? 'border-mentor bg-mentor' : 'border-student bg-student'} text-ink-950` : 'border-ink-700'}`}>
                    {active && <Check className="size-3" strokeWidth={3} />}
                  </span>
                </span>
                <span className={`text-sm font-medium ${active ? 'text-ink-100' : 'text-ink-300'}`}>{tr(r.title)}</span>
                <span className="text-xs leading-relaxed text-ink-500">{tr(r.body)}</span>
              </label>
            );
          })}
        </fieldset>

        <Field label={tr('Full name')} error={nameError}>
          <Input name="fullName" autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} onBlur={leave('name')} maxLength={80} required />
        </Field>
        <Field label={tr('Email')} error={emailError}>
          <Input name="email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} onBlur={leave('email')} required />
        </Field>
        <Field label={tr('Password')} hint={tr('At least 8 characters')} error={passwordError}>
          <PasswordInput name="password" autoComplete="new-password" meter value={password} onChange={(e) => setPassword(e.target.value)} onBlur={leave('password')} required />
        </Field>

        <FormError message={error} />
        <SubmitButton busy={busy}>{tr(role === 'mentor' ? 'Create mentor account' : 'Create student account')}</SubmitButton>
      </form>
    </AuthShell>
  );
}

function friendly(message: string) {
  if (/already registered|already exists/i.test(message)) return 'An account with this email already exists. Try logging in.';
  if (/rate limit/i.test(message)) return 'Too many sign-up emails were sent just now. Please try again in a while.';
  if (/password/i.test(message)) return message;
  if (/email/i.test(message)) return 'Please enter a valid email address.';
  return message;
}

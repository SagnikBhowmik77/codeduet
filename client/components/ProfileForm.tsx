'use client';

import { useState } from 'react';
import { api, type ApiError, type Me } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { FormError } from './AuthShell';
import { Button } from './ui/Button';
import { Field, Input, TagInput, Textarea } from './ui/Field';

// Name, bio and skills (PATCH /api/me). Used by the dashboard's profile card and by Settings.
export function ProfileForm({ me, onSaved, onCancel }: { me: Me; onSaved: (me: Me) => void; onCancel: () => void }) {
  const t = useT();
  const [fullName, setFullName] = useState(me.fullName);
  const [bio, setBio] = useState(me.bio);
  const [skills, setSkills] = useState<string[]>(me.skills);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameError = !fullName.trim() ? t('Enter your name.') : null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (nameError) return;
    setError(null);
    setBusy(true);
    try {
      const { user } = await api<{ user: Me }>('/api/me', { method: 'PATCH', body: JSON.stringify({ fullName: fullName.trim(), bio, skills }) });
      onSaved(user);
    } catch (err) {
      const e = err as ApiError;
      const field = e.details && Object.entries(e.details)[0];
      setError(field ? `${field[0]}: ${field[1][0]}` : e.message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-5" noValidate>
      <Field label={t('Name')} error={nameError}>
        <Input value={fullName} onChange={(e) => setFullName(e.target.value)} maxLength={80} autoComplete="name" />
      </Field>
      <Field label={t('Bio')} hint={t('{0} of 500 characters', String(bio.length))} optional>
        <Textarea value={bio} onChange={(e) => setBio(e.target.value)} maxLength={500} rows={3} />
      </Field>
      <Field label={t('Skills')} hint={t('Press Enter after each one.')} optional>
        <TagInput value={skills} onChange={setSkills} max={15} maxLength={30} placeholder={t('Add a skill')} />
      </Field>
      <FormError message={error} />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t('Cancel')}
        </Button>
        <Button type="submit" loading={busy}>
          {t('Save profile')}
        </Button>
      </div>
    </form>
  );
}

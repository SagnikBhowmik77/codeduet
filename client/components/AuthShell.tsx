'use client';

import { AlertCircle, Code2, History, Video } from 'lucide-react';
import Link from 'next/link';
import { DisplayMenu } from './Display';
import { Wordmark } from './Logo';
import { Button } from './ui/Button';
import { useT } from '@/lib/i18n';

// The sign-in pages (redesign, phase 2): the form on a glowing card on the left, and on wide
// screens a panel on the right showing what is waiting inside (a still from a real session and
// three things the product does; no invented quotes). Phones get the card alone.

export function AuthShell({ title, subtitle, icon, footer, children }: { title: string; subtitle: React.ReactNode; icon?: React.ReactNode; footer?: React.ReactNode; children: React.ReactNode }) {
  const t = useT();
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <main id="main" tabIndex={-1} className="flex min-w-0 flex-col px-5 py-5 outline-none sm:px-10 sm:py-6">
        <header className="flex items-center justify-between">
          <Link href="/" aria-label={t('CodeDuet home')} className="rounded-lg transition-opacity duration-fast hover:opacity-80">
            <Wordmark />
          </Link>
          <DisplayMenu />
        </header>
        <div className="flex flex-1 items-center justify-center py-10">
          <div className="w-full max-w-[420px] animate-fade-up 2xl:max-w-[500px]">
            <div className="border-beam rounded-2xl border border-line-strong bg-ink-900/75 p-6 shadow-float backdrop-blur-sm sm:p-8">
              {icon && (
                <span aria-hidden="true" className="mb-5 grid size-11 place-items-center rounded-xl border border-accent/25 bg-accent/10 text-accent [&_svg]:size-5">
                  {icon}
                </span>
              )}
              <h1 className="text-2xl font-semibold tracking-heading">{title}</h1>
              <p className="mt-1.5 text-sm leading-relaxed text-ink-300">{subtitle}</p>
              <div className="mt-7">{children}</div>
            </div>
            {footer && <div className="mt-6 text-center text-sm text-ink-300">{footer}</div>}
          </div>
        </div>
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-500">
          <span>© 2026 CodeDuet</span>
          <Link href="/privacy" className="underline-offset-4 hover:text-ink-100 hover:underline">
            {t('Privacy')}
          </Link>
          <Link href="/terms" className="underline-offset-4 hover:text-ink-100 hover:underline">
            {t('Terms')}
          </Link>
        </p>
      </main>
      <BrandPanel />
    </div>
  );
}

function BrandPanel() {
  const t = useT();
  const facts = [
    { icon: Code2, title: t('One editor, two cursors'), body: t('Write and run Python or JavaScript together, live.') },
    { icon: Video, title: t('Face to face'), body: t('A private video call right beside the code.') },
    { icon: History, title: t('Every session, replayable'), body: t('Replay the code, then read the AI recap.') },
  ];
  return (
    <aside aria-label={t('About CodeDuet')} className="relative hidden overflow-hidden border-l border-line bg-ink-950 lg:flex lg:flex-col lg:justify-center lg:px-12 xl:px-16">
      <div aria-hidden="true" className="absolute inset-0 bg-[radial-gradient(60%_50%_at_70%_20%,rgb(var(--mentor)/0.22),transparent_70%),radial-gradient(50%_45%_at_20%_90%,rgb(var(--student)/0.14),transparent_70%)]" />
      <div aria-hidden="true" className="dot-grid absolute inset-0 opacity-60" />
      <div className="relative mx-auto flex w-full max-w-[560px] flex-col gap-10 2xl:max-w-[760px]">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-accent">{t('Inside a session')}</p>
          <p className="mt-3 text-[2rem] font-semibold leading-[1.1] tracking-display text-ink-100">{t('Code together as if you shared a desk.')}</p>
        </div>
        <div className="relative">
          <div className="rounded-2xl border border-line-strong bg-ink-900/80 p-1.5 shadow-float [transform:perspective(1600px)_rotateY(-8deg)_rotateX(4deg)]">
            {/* A frame from the recorded session on the landing page. Decorative: the text says it. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/media/hero-room-poster.jpg" alt="" width={1440} height={756} decoding="async" className="block h-auto w-full rounded-xl border border-line" />
          </div>
          <span aria-hidden="true" className="glass absolute -bottom-5 -left-6 flex items-center gap-2 rounded-2xl border border-line-strong px-3.5 py-2.5 text-[13px] text-ink-100 shadow-float">
            <span className="size-2 rounded-full bg-success" />
            {t('Live · synced')}
          </span>
        </div>
        <ul className="grid gap-5 xl:grid-cols-3">
          {facts.map((f) => (
            <li key={f.title} className="flex gap-3 xl:flex-col xl:gap-2">
              <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-xl border border-line-strong bg-ink-900 text-accent">
                <f.icon className="size-4" />
              </span>
              <span>
                <span className="block text-sm font-medium text-ink-100">{f.title}</span>
                <span className="mt-0.5 block text-[13px] leading-relaxed text-ink-300">{f.body}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}

// A form's error, said plainly, announced to screen readers. Used across the app.
export function FormError({ message }: { message: string | null }) {
  const tr = useT();
  if (!message) return null;
  return (
    <p role="alert" className="flex items-start gap-2 rounded-xl border border-red-400/35 bg-red-400/10 px-3.5 py-2.5 text-sm leading-relaxed text-red-200">
      <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-red-300" />
      <span>{tr(message)}</span>
    </p>
  );
}

export function SubmitButton({ busy, children }: { busy: boolean; children: React.ReactNode }) {
  return (
    <Button type="submit" size="lg" loading={busy} className="w-full">
      {children}
    </Button>
  );
}

// Is this shaped like an email address? (The server and Supabase check it properly.)
export const looksLikeEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

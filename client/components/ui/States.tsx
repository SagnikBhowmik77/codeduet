'use client';

import * as TabsPrimitive from '@radix-ui/react-tabs';
import { Check, RotateCw } from 'lucide-react';
import { motion } from 'motion/react';
import { useId } from 'react';
import { useT } from '@/lib/i18n';
import { Button, cn } from './Button';

// States every screen needs: empty, error, steps, tabs, and the page header.

// ── Illustrations: small animated line drawings in the tokens (no image files needed) ──

export type IllustrationKind = 'code' | 'search' | 'calendar' | 'chat' | 'bell' | 'homework' | 'lost' | 'offline' | 'error' | 'people' | 'trophy' | 'shield' | 'book';

export function Illustration({ kind, className }: { kind: IllustrationKind; className?: string }) {
  const id = useId();
  const stroke = 'rgb(var(--ink-500))';
  const soft = 'rgb(var(--line) / 0.10)';
  return (
    <svg viewBox="0 0 160 120" fill="none" aria-hidden="true" className={cn('h-28 w-36', className)}>
      <defs>
        <radialGradient id={`${id}-g`} cx="50%" cy="55%" r="50%">
          <stop offset="0" stopColor="rgb(var(--mentor))" stopOpacity="0.22" />
          <stop offset="1" stopColor="rgb(var(--mentor))" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx="80" cy="64" rx="72" ry="52" fill={`url(#${id}-g)`} />
      <g className="animate-float" style={{ transformOrigin: '80px 60px' }}>
        {kind === 'code' && (
          <>
            <rect x="30" y="22" width="100" height="72" rx="10" fill="rgb(var(--ink-900))" stroke={soft} />
            <path d="M30 36h100" stroke={soft} />
            {[44, 54, 64, 74].map((y, i) => (
              <rect key={y} x={i % 2 ? 52 : 42} y={y} width={[44, 58, 36, 50][i]} height="4" rx="2" fill={i === 1 ? 'rgb(var(--mentor) / 0.7)' : stroke} opacity={i === 1 ? 1 : 0.5} />
            ))}
            <rect x="96" y="62" width="2" height="12" rx="1" fill="rgb(var(--student))" className="animate-pulse" />
          </>
        )}
        {kind === 'search' && (
          <>
            {[34, 48, 62, 76].map((y, i) => (
              <rect key={y} x="28" y={y} width={[70, 54, 64, 40][i]} height="5" rx="2.5" fill={stroke} opacity="0.4" />
            ))}
            <circle cx="104" cy="56" r="20" stroke="rgb(var(--mentor))" strokeWidth="5" fill="rgb(var(--ink-950) / 0.6)" />
            <path d="m118 70 14 14" stroke="rgb(var(--mentor))" strokeWidth="6" strokeLinecap="round" />
          </>
        )}
        {kind === 'calendar' && (
          <>
            <rect x="38" y="24" width="84" height="74" rx="12" fill="rgb(var(--ink-900))" stroke={soft} />
            <path d="M38 44h84" stroke={soft} />
            <rect x="38" y="24" width="84" height="20" rx="12" fill="rgb(var(--mentor) / 0.25)" />
            {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
              <rect key={i} x={50 + (i % 3) * 22} y={52 + Math.floor(i / 3) * 14} width="14" height="8" rx="2" fill={i === 4 ? 'rgb(var(--mentor))' : stroke} opacity={i === 4 ? 1 : 0.35} />
            ))}
          </>
        )}
        {kind === 'chat' && (
          <>
            <rect x="26" y="26" width="72" height="30" rx="12" fill="rgb(var(--ink-800))" stroke={soft} />
            <rect x="38" y="38" width="44" height="5" rx="2.5" fill={stroke} opacity="0.6" />
            <rect x="62" y="64" width="72" height="30" rx="12" fill="rgb(var(--mentor) / 0.22)" stroke="rgb(var(--mentor) / 0.4)" />
            <rect x="74" y="76" width="36" height="5" rx="2.5" fill="rgb(var(--mentor))" opacity="0.8" />
          </>
        )}
        {kind === 'bell' && (
          <>
            <path d="M80 26c-17 0-26 13-26 28v16l-8 10h68l-8-10V54c0-15-9-28-26-28Z" fill="rgb(var(--ink-900))" stroke={stroke} strokeWidth="3" strokeLinejoin="round" />
            <path d="M72 86a8 8 0 0 0 16 0" stroke={stroke} strokeWidth="3" strokeLinecap="round" />
            <circle cx="100" cy="32" r="7" fill="rgb(var(--mentor))" />
          </>
        )}
        {kind === 'homework' && (
          <>
            <rect x="42" y="20" width="76" height="82" rx="10" fill="rgb(var(--ink-900))" stroke={soft} />
            {[38, 56, 74].map((y, i) => (
              <g key={y}>
                <rect x="54" y={y - 6} width="12" height="12" rx="3" fill={i < 2 ? 'rgb(var(--success) / 0.25)' : 'none'} stroke={i < 2 ? 'rgb(var(--success))' : stroke} strokeWidth="2" />
                {i < 2 && <path d={`M57 ${y}l2.5 2.5L64 ${y - 4}`} stroke="rgb(var(--success))" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />}
                <rect x="74" y={y - 2} width={[32, 26, 30][i]} height="4" rx="2" fill={stroke} opacity="0.5" />
              </g>
            ))}
          </>
        )}
        {(kind === 'lost' || kind === 'error') && (
          <>
            <path d="M58 34 34 60l24 26" stroke="rgb(var(--mentor))" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
            <path d="m110 40 16 20-24 26" stroke="rgb(var(--student))" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" transform={kind === 'lost' ? 'rotate(14 110 60)' : undefined} />
            <circle cx="80" cy="60" r="5" fill={kind === 'error' ? 'rgb(var(--red-300))' : 'rgb(var(--ink-100))'} />
          </>
        )}
        {kind === 'people' && (
          <>
            <path d="M62 60h36" stroke="rgb(var(--mentor) / 0.55)" strokeWidth="3" strokeDasharray="4 5" strokeLinecap="round" />
            <circle cx="46" cy="52" r="13" fill="rgb(var(--mentor) / 0.25)" stroke="rgb(var(--mentor))" strokeWidth="3" />
            <path d="M24 92c2-14 12-21 22-21s20 7 22 21" fill="rgb(var(--ink-900))" stroke="rgb(var(--mentor))" strokeWidth="3" strokeLinecap="round" />
            <circle cx="114" cy="52" r="13" fill="rgb(var(--student) / 0.2)" stroke="rgb(var(--student))" strokeWidth="3" />
            <path d="M92 92c2-14 12-21 22-21s20 7 22 21" fill="rgb(var(--ink-900))" stroke="rgb(var(--student))" strokeWidth="3" strokeLinecap="round" />
          </>
        )}
        {kind === 'trophy' && (
          <>
            <path d="M58 26h44v22a22 22 0 0 1-44 0V26Z" fill="rgb(var(--mentor) / 0.22)" stroke="rgb(var(--mentor))" strokeWidth="3" strokeLinejoin="round" />
            <path d="M58 34H46a10 10 0 0 0 12 16M102 34h12a10 10 0 0 1-12 16" stroke="rgb(var(--mentor))" strokeWidth="3" strokeLinecap="round" />
            <path d="M80 70v12M64 96h32M70 96l2-14h16l2 14" stroke={stroke} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
            <path d="m80 36 3 6 6 1-4.5 4 1 6-5.5-3-5.5 3 1-6-4.5-4 6-1Z" fill="rgb(var(--ink-100))" />
          </>
        )}
        {kind === 'shield' && (
          <>
            <path d="M80 22 50 34v24c0 20 13 32 30 40 17-8 30-20 30-40V34L80 22Z" fill="rgb(var(--ink-900))" stroke="rgb(var(--mentor))" strokeWidth="3" strokeLinejoin="round" />
            <path d="m67 60 9 9 17-18" stroke="rgb(var(--success))" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
          </>
        )}
        {kind === 'book' && (
          <>
            <path d="M80 34c-10-7-24-9-42-8v62c18-1 32 1 42 8 10-7 24-9 42-8V26c-18-1-32 1-42 8Z" fill="rgb(var(--ink-900))" stroke={soft} strokeWidth="2" />
            <path d="M80 34v62" stroke={stroke} strokeWidth="2" />
            {[44, 54, 64].map((y, i) => (
              <rect key={y} x="48" y={y} width={[24, 20, 22][i]} height="4" rx="2" fill={stroke} opacity="0.5" />
            ))}
            <rect x="90" y="44" width="22" height="4" rx="2" fill="rgb(var(--mentor) / 0.8)" />
            <rect x="90" y="54" width="18" height="4" rx="2" fill={stroke} opacity="0.5" />
            <path d="M104 22v22l5-4 5 4V22" fill="rgb(var(--student) / 0.3)" stroke="rgb(var(--student))" strokeWidth="2" strokeLinejoin="round" />
          </>
        )}
        {kind === 'offline' && (
          <>
            <path d="M50 84h62a18 18 0 0 0 0-36 26 26 0 0 0-50-4 20 20 0 0 0-12 40Z" fill="rgb(var(--ink-900))" stroke={stroke} strokeWidth="3" strokeLinejoin="round" />
            <path d="M44 30 116 94" stroke="rgb(var(--amber-300))" strokeWidth="4" strokeLinecap="round" />
          </>
        )}
      </g>
    </svg>
  );
}

// ── Empty state: an illustration, a friendly headline, one sentence and one clear action ──

export function EmptyState({ kind = 'code', title, body, action, className }: { kind?: IllustrationKind; title: React.ReactNode; body?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex grow flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-line-strong bg-ink-900/40 px-6 py-10 text-center', className)}>
      <Illustration kind={kind} />
      <h3 className="text-base font-semibold tracking-heading text-ink-100">{title}</h3>
      {body && <p className="max-w-md text-sm leading-relaxed text-ink-300">{body}</p>}
      {action && <div className="mt-2 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

// ── Error state: what happened, in plain words, and a way to try again ──

export function ErrorState({ title, body, onRetry, className }: { title?: React.ReactNode; body?: React.ReactNode; onRetry?: () => void; className?: string }) {
  const t = useT();
  return (
    <div role="alert" className={cn('flex flex-col items-center justify-center gap-3 rounded-2xl border border-red-300/25 bg-red-300/[0.04] px-6 py-10 text-center', className)}>
      <Illustration kind="error" />
      <h3 className="text-base font-semibold tracking-heading">{title ?? t('That didn’t load')}</h3>
      <p className="max-w-sm text-sm text-ink-300">{body ?? t('Check your connection and try again. Nothing you typed has been lost.')}</p>
      {onRetry && (
        <Button variant="secondary" onClick={onRetry} className="mt-2">
          <RotateCw aria-hidden="true" />
          {t('Try again')}
        </Button>
      )}
    </div>
  );
}

// ── Stepper (e.g. two-step sign-in setup) ──

export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  const t = useT();
  return (
    <ol className="flex items-center gap-2" aria-label={t('Progress')}>
      {steps.map((s, i) => {
        const done = i < current;
        const now = i === current;
        return (
          <li key={s} className="flex flex-1 items-center gap-2" aria-current={now ? 'step' : undefined}>
            <span className={cn('grid size-7 shrink-0 place-items-center rounded-full border text-xs font-semibold transition-colors duration-base', done ? 'border-accent bg-accent text-ink-950' : now ? 'border-accent text-accent' : 'border-line-strong text-ink-500')}>
              {done ? <Check className="size-3.5" strokeWidth={3} aria-hidden="true" /> : i + 1}
            </span>
            <span className={cn('hidden text-[13px] sm:inline', now ? 'font-medium text-ink-100' : 'text-ink-500')}>{s}</span>
            {done && <span className="sr-only">{t('(done)')}</span>}
            {i < steps.length - 1 && <span className={cn('h-px flex-1 transition-colors duration-slow', done ? 'bg-accent' : 'bg-line-strong')} aria-hidden="true" />}
          </li>
        );
      })}
    </ol>
  );
}

// ── Tabs, with an indicator that slides between them ──

export function Tabs({ tabs, value, onValueChange, children, className, label }: { tabs: { id: string; label: React.ReactNode; count?: number }[]; value: string; onValueChange: (v: string) => void; children?: React.ReactNode; className?: string; label: string }) {
  const id = useId();
  return (
    <TabsPrimitive.Root value={value} onValueChange={onValueChange} className={cn('flex flex-col gap-4', className)}>
      <TabsPrimitive.List aria-label={label} className="relative flex gap-1 border-b border-line">
        {tabs.map((tab) => (
          <TabsPrimitive.Trigger key={tab.id} value={tab.id} className="relative -mb-px flex h-10 items-center gap-2 px-3 text-sm text-ink-300 outline-none transition-colors duration-fast hover:text-ink-100 data-[state=active]:text-ink-100">
            {tab.label}
            {tab.count !== undefined && <span className="rounded-full bg-ink-800 px-1.5 text-2xs tabular-nums text-ink-300">{tab.count}</span>}
            {value === tab.id && <motion.span layoutId={`${id}-tab`} className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-accent" transition={{ type: 'spring', stiffness: 400, damping: 32 }} />}
          </TabsPrimitive.Trigger>
        ))}
      </TabsPrimitive.List>
      {children}
    </TabsPrimitive.Root>
  );
}
export const TabPanel = TabsPrimitive.Content;

// ── Page header: where am I, what is this for, the main action ──

export function PageHeader({ eyebrow, title, description, actions }: { eyebrow?: React.ReactNode; title: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex max-w-3xl flex-col gap-2">
        {eyebrow && <p className="text-xs font-medium uppercase tracking-[0.14em] text-accent">{eyebrow}</p>}
        <h1 className="text-3xl font-semibold tracking-display sm:text-[34px]">{title}</h1>
        {description && <p className="text-[15px] leading-relaxed text-ink-300">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}

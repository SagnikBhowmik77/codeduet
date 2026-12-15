'use client';

import { useReducedMotion, motion } from 'motion/react';
import { NumberTicker } from './NumberTicker';
import { AlertTriangle, CheckCircle2, Clock, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useLang, useT } from '@/lib/i18n';
import { cn } from './Button';

// Things that show data: cards, badges, avatars, skeletons, stat tiles with sparklines, progress
// rings, counters, due dates. Status always has an icon and a word, never colour alone.

// ── Card, with an optional spotlight that follows the pointer ──

export function Card({ spotlight, interactive, className, children, ...props }: React.HTMLAttributes<HTMLDivElement> & { spotlight?: boolean; interactive?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const onMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--spot-x', `${e.clientX - r.left}px`);
    el.style.setProperty('--spot-y', `${e.clientY - r.top}px`);
  }, []);
  return (
    <div
      ref={ref}
      onPointerMove={spotlight ? onMove : undefined}
      className={cn('card', spotlight && 'spotlight', interactive && 'transition-[transform,border-color,box-shadow] duration-base ease-out hover:-translate-y-0.5 hover:border-line-strong hover:shadow-float', className)}
      {...props}
    >
      {children}
    </div>
  );
}

// ── Badge and status pill ──

const TONES = {
  neutral: 'border-line-strong bg-ink-800/70 text-ink-300',
  accent: 'border-accent/30 bg-accent/10 text-accent',
  student: 'border-student/30 bg-student/10 text-student',
  success: 'border-success/30 bg-success/10 text-success',
  warning: 'border-amber-300/30 bg-amber-300/10 text-amber-300',
  danger: 'border-red-300/30 bg-red-300/10 text-red-300',
} as const;
export type Tone = keyof typeof TONES;

export function Badge({ tone = 'neutral', icon: Icon, className, children }: { tone?: Tone; icon?: LucideIcon; className?: string; children: React.ReactNode }) {
  return (
    <span className={cn('inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 text-xs font-medium', TONES[tone], className)}>
      {Icon && <Icon className="size-3.5" aria-hidden="true" />}
      {children}
    </span>
  );
}

// A count on a nav item or the bell.
export function CountBadge({ count, label }: { count: number; label: string }) {
  if (count <= 0) return null;
  return (
    <span className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-accent px-1 text-2xs font-semibold tabular-nums text-ink-950" role="img" aria-label={label}>
      {count > 99 ? '99+' : count}
    </span>
  );
}

// ── Avatar: a photo, or initials on a gradient; a presence dot; a glow ring while speaking ──

const GRADIENTS = ['from-[#8B7BFF] to-[#5B45E0]', 'from-[#35C8E0] to-[#0B7285]', 'from-[#A396FF] to-[#35C8E0]', 'from-[#6E5BFF] to-[#2A2E3A]'];
export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}
function hash(s: string) {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0;
  return Math.abs(h);
}

export function Avatar({ name, src, size = 36, presence, speaking, role, className }: { name: string; src?: string | null; size?: number; presence?: 'online' | 'away' | 'offline'; speaking?: boolean; role?: 'mentor' | 'student'; className?: string }) {
  const t = useT();
  const ring = role === 'mentor' ? 'ring-mentor' : role === 'student' ? 'ring-student' : 'ring-accent';
  return (
    <span className={cn('relative inline-flex shrink-0', className)} style={{ width: size, height: size }}>
      {speaking && <span className={cn('absolute inset-0 animate-pulse-ring rounded-full', role === 'student' ? 'bg-student/40' : 'bg-mentor/40')} aria-hidden="true" />}
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- remote avatars from Supabase storage or GitHub
        <img src={src} alt="" className={cn('relative size-full rounded-full object-cover', speaking && `ring-2 ${ring} ring-offset-2 ring-offset-ink-950`)} />
      ) : (
        <span
          aria-hidden="true"
          className={cn('relative grid size-full place-items-center rounded-full bg-gradient-to-br font-semibold text-white', GRADIENTS[hash(name) % GRADIENTS.length], speaking && `ring-2 ${ring} ring-offset-2 ring-offset-ink-950`)}
          style={{ fontSize: Math.max(10, size * 0.38) }}
        >
          {initials(name)}
        </span>
      )}
      <span className="sr-only">{name}</span>
      {presence && (
        <span
          className={cn('absolute bottom-0 right-0 rounded-full border-2 border-ink-950', presence === 'online' ? 'bg-success' : presence === 'away' ? 'bg-amber-400' : 'bg-ink-500')}
          style={{ width: Math.max(8, size * 0.28), height: Math.max(8, size * 0.28) }}
          role="img"
          aria-label={presence === 'online' ? t('Online') : presence === 'away' ? t('Away') : t('Offline')}
        />
      )}
    </span>
  );
}

// ── Skeleton ──

export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn('skeleton block h-4', className)} />;
}

export { NumberTicker };

// ── Sparkline: a small trend line under a stat (one series, so no legend; the tile names it) ──

export function Sparkline({ data, className, label }: { data: number[]; className?: string; label: string }) {
  const id = useId();
  if (data.length < 2) return null;
  const w = 120;
  const h = 32;
  const max = Math.max(...data, 1);
  const pts = data.map((v, i) => [(i / (data.length - 1)) * w, h - 2 - (v / max) * (h - 6)] as const);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className={cn('h-8 w-full overflow-visible', className)} role="img" aria-label={label}>
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="rgb(var(--mentor))" stopOpacity="0.28" />
          <stop offset="1" stopColor="rgb(var(--mentor))" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L${w},${h} L0,${h} Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke="rgb(var(--mentor))" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function StatTile({ label, value, decimals, suffix, trend, trendLabel, icon: Icon, hint }: { label: string; value: number; decimals?: number; suffix?: string; trend?: number[]; trendLabel?: string; icon?: LucideIcon; hint?: string }) {
  return (
    <Card spotlight className="flex flex-col gap-3 p-5">
      <div className="flex items-center justify-between text-[13px] text-ink-300">
        <span>{label}</span>
        {Icon && (
          <span className="grid size-8 place-items-center rounded-lg border border-line bg-ink-800/60 text-ink-300">
            <Icon className="size-4" aria-hidden="true" />
          </span>
        )}
      </div>
      <p className="text-3xl font-semibold tracking-heading">
        <NumberTicker value={value} decimals={decimals} />
        {suffix && <span className="ml-1 text-base font-normal text-ink-500">{suffix}</span>}
      </p>
      {trend && <Sparkline data={trend} label={trendLabel ?? label} />}
      {hint && <p className="text-xs text-ink-500">{hint}</p>}
    </Card>
  );
}

// ── Progress ring (a score like 8 / 10, or a share) ──

export function ProgressRing({ value, max = 100, size = 88, stroke = 7, label, children }: { value: number; max?: number; size?: number; stroke?: number; label: string; children?: React.ReactNode }) {
  // The server cannot know about reduced motion, so both start empty; with it the fill is instant.
  const reduce = useReducedMotion();
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const share = Math.max(0, Math.min(1, max ? value / max : 0));
  const tone = share >= 0.8 ? 'rgb(var(--success))' : share >= 0.5 ? 'rgb(var(--mentor))' : 'rgb(var(--amber-300))';
  return (
    <span className="relative inline-grid place-items-center" style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgb(var(--ink-800))" strokeWidth={stroke} />
        <motion.circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={tone} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} initial={{ strokeDashoffset: c }} animate={{ strokeDashoffset: c * (1 - share) }} transition={{ duration: reduce ? 0 : 0.9, ease: [0.16, 1, 0.3, 1] }} />
      </svg>
      <span className="absolute inset-0 grid place-items-center text-center" aria-hidden="true">
        {children}
      </span>
    </span>
  );
}

// ── Due date: "Due in 2 days", amber under 24 hours, red once it has passed ──

export function DueBadge({ due, done }: { due: string; done?: boolean }) {
  const t = useT();
  const lang = useLang();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  const ms = Date.parse(due) - now;
  const rtf = new Intl.RelativeTimeFormat(lang === 'hi' ? 'hi' : 'en', { numeric: 'auto' });
  const abs = Math.abs(ms);
  const [n, unit]: [number, Intl.RelativeTimeFormatUnit] = abs < 3_600_000 ? [Math.round(ms / 60_000), 'minute'] : abs < 86_400_000 ? [Math.round(ms / 3_600_000), 'hour'] : [Math.round(ms / 86_400_000), 'day'];
  const when = rtf.format(n, unit);
  if (done) return <Badge tone="neutral" icon={CheckCircle2}>{t('Due {0}', when)}</Badge>;
  if (ms < 0) return <Badge tone="danger" icon={AlertTriangle}>{t('Overdue, due {0}', when)}</Badge>;
  return (
    <Badge tone={ms < 86_400_000 ? 'warning' : 'neutral'} icon={Clock}>
      {t('Due {0}', when)}
    </Badge>
  );
}

// ── Keyboard key ──

export function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}

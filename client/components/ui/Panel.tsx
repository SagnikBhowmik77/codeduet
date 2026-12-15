'use client';

import type { LucideIcon } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { cn } from './Button';
import { Avatar, Card } from './Data';

// Phase 6 building blocks: a titled panel (the card every "everything else" page is made of), the
// cover banner on profiles, and a compact Mon–Sun strip for open days.

// A card with a heading row: optional icon tile, title, one line of description, and an aside
// (a count, a link or a control) on the right.
export function Panel({
  title,
  description,
  icon: Icon,
  aside,
  children,
  className,
  id,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  icon?: LucideIcon;
  aside?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
  id?: string;
}) {
  const headingId = id ? `${id}-h` : undefined;
  return (
    <Card id={id} role={id ? 'region' : undefined} aria-labelledby={headingId} className={cn('flex min-w-0 flex-col gap-4 p-5', className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          {Icon && (
            <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-ink-800/60 text-accent" aria-hidden="true">
              <Icon className="size-4" />
            </span>
          )}
          <div className="min-w-0">
            <h2 id={headingId} className="text-[15px] font-semibold tracking-heading text-ink-100">
              {title}
            </h2>
            {description && <p className="mt-0.5 text-[13px] leading-relaxed text-ink-300">{description}</p>}
          </div>
        </div>
        {aside && <div className="flex shrink-0 items-center gap-2">{aside}</div>}
      </div>
      {children}
    </Card>
  );
}

function hash(s: string) {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0;
  return Math.abs(h);
}

// The banner on a profile: two soft glows placed by the person's id (the same person always gets
// the same banner), a dot grid, and the avatar overlapping the lower edge. Mentors lead with violet,
// students with cyan. Decorative only: the name and facts below it are ordinary text.
export function ProfileCover({
  seed,
  name,
  src,
  role,
  actions,
  children,
}: {
  seed: string;
  name: string;
  src?: string | null;
  role: 'mentor' | 'student';
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const h = hash(seed);
  const x = 18 + (h % 50);
  const y = 10 + ((h >> 3) % 60);
  const [a, b] = role === 'mentor' ? ['--mentor', '--student'] : ['--student', '--mentor'];
  return (
    <Card className="overflow-hidden p-0">
      <div
        aria-hidden="true"
        className="relative h-28 sm:h-36"
        style={{
          backgroundImage: `radial-gradient(55% 140% at ${x}% ${y}%, rgb(var(${a}) / 0.42), transparent 70%), radial-gradient(45% 120% at ${100 - x / 2}% 100%, rgb(var(${b}) / 0.26), transparent 72%), linear-gradient(135deg, rgb(var(--ink-800)), rgb(var(--ink-900)))`,
        }}
      >
        <div className="absolute inset-0 opacity-70 [background-image:radial-gradient(rgb(var(--line)/0.16)_1px,transparent_1px)] [background-size:18px_18px] [mask-image:linear-gradient(to_bottom,black,transparent)]" />
      </div>
      <div className="relative px-5 pb-5 sm:px-6 sm:pb-6">
        <div className="-mt-11 flex flex-wrap items-end justify-between gap-3 sm:-mt-12">
          <Avatar name={name} src={src} size={88} role={role} className="rounded-full ring-4 ring-ink-900" />
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
        <div className="mt-4 flex flex-col gap-3">{children}</div>
      </div>
    </Card>
  );
}

// A small calendar leaf: month, day number, weekday, in the reader's own time zone.
export function DateBlock({ iso, muted, className }: { iso: string; muted?: boolean; className?: string }) {
  const d = new Date(iso);
  return (
    <span
      aria-hidden="true"
      className={cn('flex w-14 shrink-0 flex-col items-center self-start overflow-hidden rounded-xl border text-center', muted ? 'border-line bg-ink-800/40 text-ink-500' : 'border-accent/25 bg-accent/10 text-ink-100', className)}
    >
      <span className={cn('w-full py-0.5 text-[10px] font-semibold uppercase tracking-wider', muted ? 'bg-ink-800/70' : 'bg-accent text-ink-950')}>{d.toLocaleDateString(undefined, { month: 'short' })}</span>
      <span className="pt-1 text-xl font-semibold leading-none tabular-nums">{d.getDate()}</span>
      <span className="pb-1.5 pt-0.5 text-[10px] text-ink-300">{d.toLocaleDateString(undefined, { weekday: 'short' })}</span>
    </span>
  );
}

export const WEEKDAY_NAMES =['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const SHORT = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

// Seven small cells, Monday first; open days are filled. The list of names is read out instead.
export function DayStrip({ days, className }: { days: number[]; className?: string }) {
  const t = useT();
  const open = new Set(days);
  const label = days.length ? t('Open on {0}', days.map((d) => t(WEEKDAY_NAMES[d])).join(', ')) : t('No open hours yet');
  return (
    <span className={cn('inline-flex items-center gap-1', className)} role="img" aria-label={label}>
      {SHORT.map((d, i) => (
        <span
          key={d}
          aria-hidden="true"
          className={cn('grid h-5 w-[22px] place-items-center rounded-[5px] text-[10px] font-medium', open.has(i) ? 'bg-accent/20 text-accent' : 'bg-ink-800/70 text-ink-500')}
        >
          {t(d)}
        </span>
      ))}
    </span>
  );
}

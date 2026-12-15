'use client';

import * as CheckboxPrimitive from '@radix-ui/react-checkbox';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import { AlertCircle, Check, ChevronDown, Eye, EyeOff, Plus, X } from 'lucide-react';
import { cloneElement, forwardRef, isValidElement, useId, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { cn } from './Button';

// Form controls. Every field has a visible label, an optional hint, and an error that says what
// to do. Errors are tied to the input (aria-describedby, aria-invalid) and keep what was typed.

const control =
  'w-full rounded-xl border border-line-strong bg-ink-950/60 px-3.5 text-sm text-ink-100 shadow-highlight outline-none transition-[border-color,box-shadow,background-color] duration-fast ease-out placeholder:text-ink-500 hover:border-ink-500/50 focus:border-accent/70 focus:bg-ink-950 focus:ring-4 focus:ring-accent/15 disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-red-400/70 aria-[invalid=true]:focus:ring-red-400/15';

export function Field({ label, hint, error, children, className, optional }: { label: React.ReactNode; hint?: React.ReactNode; error?: string | null; children: React.ReactElement<{ id?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }>; className?: string; optional?: boolean }) {
  const t = useT();
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const child = isValidElement(children) ? cloneElement(children, { id, 'aria-describedby': [hintId, errorId].filter(Boolean).join(' ') || undefined, 'aria-invalid': error ? true : undefined }) : children;
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="flex items-baseline justify-between text-[13px] font-medium text-ink-100">
        {label}
        {optional && <span className="text-xs font-normal text-ink-500">{t('Optional')}</span>}
      </label>
      {child}
      {hint && !error && (
        <p id={hintId} className="text-xs text-ink-500">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="flex items-center gap-1.5 text-xs text-red-300">
          <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
          {error}
        </p>
      )}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...props }, ref) {
  return <input ref={ref} className={cn(control, 'h-10 touch:h-11', className)} {...props} />;
});

// A short list typed one item at a time (skills, languages): Enter or a comma adds, Backspace on an
// empty box removes the last one, and each chip has its own remove button. Pasting "a, b, c" adds all.
export function TagInput({ value, onChange, max = 15, maxLength = 30, placeholder, suggestions = [], id, className, ...aria }: { value: string[]; onChange: (next: string[]) => void; max?: number; maxLength?: number; placeholder?: string; suggestions?: string[]; id?: string; className?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }) {
  const t = useT();
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const has = (s: string) => value.some((v) => v.toLowerCase() === s.toLowerCase());
  const add = (text: string) => {
    const items = text
      .split(',')
      .map((s) => s.trim().slice(0, maxLength))
      .filter(Boolean);
    const next = [...value];
    for (const item of items) if (next.length < max && !next.some((v) => v.toLowerCase() === item.toLowerCase())) next.push(item);
    if (next.length !== value.length) onChange(next);
    setDraft('');
  };
  const full = value.length >= max;
  const open = suggestions.filter((s) => !has(s)).slice(0, 8);
  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <div onClick={() => inputRef.current?.focus()} className={cn(control, 'flex min-h-10 cursor-text flex-wrap items-center gap-1.5 px-2 py-1.5 focus-within:border-accent/70 focus-within:bg-ink-950 focus-within:ring-4 focus-within:ring-accent/15', aria['aria-invalid'] && 'border-red-400/70')}>
        {value.map((v) => (
          <span key={v} className="inline-flex h-7 items-center gap-1 rounded-lg border border-line-strong bg-ink-800/80 pl-2.5 pr-1 text-[13px] text-ink-100">
            {v}
            <button type="button" onClick={() => onChange(value.filter((x) => x !== v))} aria-label={t('Remove {0}', v)} className="grid size-5 place-items-center rounded-md text-ink-500 transition-colors duration-fast hover:bg-ink-700 hover:text-ink-100">
              <X className="size-3" aria-hidden="true" />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          id={id}
          {...aria}
          value={draft}
          disabled={full}
          maxLength={maxLength * 4}
          placeholder={full ? t('That is the most you can add') : value.length ? '' : placeholder}
          onChange={(e) => (e.target.value.includes(',') ? add(e.target.value) : setDraft(e.target.value))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && draft.trim()) {
              e.preventDefault();
              add(draft);
            } else if (e.key === 'Backspace' && !draft && value.length) {
              onChange(value.slice(0, -1));
            }
          }}
          onBlur={() => draft.trim() && add(draft)}
          className="h-7 min-w-[8rem] flex-1 bg-transparent px-1.5 text-sm text-ink-100 outline-none placeholder:text-ink-500 disabled:cursor-not-allowed"
        />
      </div>
      {open.length > 0 && !full && (
        <div className="flex flex-wrap gap-1.5">
          <span className="sr-only">{t('Suggestions')}</span>
          {open.map((s) => (
            <button key={s} type="button" onClick={() => add(s)} aria-label={t('Add {0}', s)} className="inline-flex h-7 items-center gap-1 rounded-lg border border-dashed border-line-strong px-2.5 text-xs text-ink-300 transition-colors duration-fast hover:border-accent/60 hover:text-ink-100">
              <Plus className="size-3" aria-hidden="true" />
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export const Textarea = forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...props }, ref) {
  return <textarea ref={ref} className={cn(control, 'min-h-24 py-2.5 leading-relaxed', className)} {...props} />;
});

export const Select = forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, children, ...props }, ref) {
  return (
    <span className={cn('relative block', className)}>
      <select ref={ref} className={cn(control, 'h-10 touch:h-11 appearance-none pr-9')} {...props}>
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-ink-500" aria-hidden="true" />
    </span>
  );
});

// How strong a password is: 0–4, from length and the kinds of characters in it.
export function passwordStrength(pw: string) {
  if (!pw) return 0;
  let s = pw.length >= 8 ? 1 : 0;
  if (pw.length >= 12) s += 1;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s += 1;
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) s += 1;
  return Math.min(4, s);
}
const STRENGTH = ['Too short', 'Weak', 'Fair', 'Good', 'Strong'];

export const PasswordInput = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement> & { meter?: boolean }>(function PasswordInput({ className, meter, value, ...props }, ref) {
  const t = useT();
  const [shown, setShown] = useState(false);
  const s = passwordStrength(String(value ?? ''));
  const tone = s <= 1 ? 'bg-red-400' : s === 2 ? 'bg-amber-400' : 'bg-success';
  return (
    <span className={cn('flex flex-col gap-2', className)}>
      <span className="relative block">
        <input ref={ref} type={shown ? 'text' : 'password'} value={value} className={cn(control, 'h-10 touch:h-11 pr-11')} {...props} />
        <button type="button" onClick={() => setShown((x) => !x)} aria-label={shown ? t('Hide password') : t('Show password')} aria-pressed={shown} className="absolute right-1 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-lg text-ink-500 transition-colors duration-fast hover:bg-ink-800 hover:text-ink-100">
          {shown ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
        </button>
      </span>
      {meter && String(value ?? '').length > 0 && (
        <span className="flex items-center gap-3" aria-live="polite">
          <span className="grid flex-1 grid-cols-4 gap-1" aria-hidden="true">
            {[1, 2, 3, 4].map((n) => (
              <span key={n} className={cn('h-1 rounded-full transition-colors duration-base', n <= s ? tone : 'bg-ink-800')} />
            ))}
          </span>
          <span className="w-20 text-right text-xs text-ink-300">{t(STRENGTH[s])}</span>
        </span>
      )}
    </span>
  );
});

export function Checkbox({ label, description, className, ...props }: React.ComponentProps<typeof CheckboxPrimitive.Root> & { label: React.ReactNode; description?: React.ReactNode }) {
  const id = useId();
  return (
    <div className={cn('flex items-start gap-3', className)}>
      <CheckboxPrimitive.Root id={id} className="peer mt-0.5 grid size-[18px] shrink-0 place-items-center rounded-md border border-line-strong bg-ink-950/60 transition-colors duration-fast hover:border-ink-500 disabled:opacity-50 data-[state=checked]:border-accent data-[state=checked]:bg-accent" {...props}>
        <CheckboxPrimitive.Indicator>
          <Check className="size-3.5 text-ink-950" strokeWidth={3} aria-hidden="true" />
        </CheckboxPrimitive.Indicator>
      </CheckboxPrimitive.Root>
      <label htmlFor={id} className="flex flex-col gap-0.5 text-sm text-ink-100 peer-disabled:opacity-50">
        {label}
        {description && <span className="text-xs text-ink-500">{description}</span>}
      </label>
    </div>
  );
}

export function Switch({ label, description, className, ...props }: React.ComponentProps<typeof SwitchPrimitive.Root> & { label: React.ReactNode; description?: React.ReactNode }) {
  const id = useId();
  return (
    <div className={cn('flex items-center justify-between gap-4', className)}>
      <label htmlFor={id} className="flex flex-col gap-0.5 text-sm text-ink-100">
        {label}
        {description && <span className="text-xs text-ink-500">{description}</span>}
      </label>
      <SwitchPrimitive.Root id={id} className="relative h-6 w-10 shrink-0 rounded-full border border-line-strong bg-ink-800 transition-colors duration-base ease-out disabled:opacity-50 data-[state=checked]:border-accent data-[state=checked]:bg-accent" {...props}>
        <SwitchPrimitive.Thumb className="block size-[18px] translate-x-0.5 rounded-full bg-ink-100 shadow transition-transform duration-base ease-out data-[state=checked]:translate-x-[18px] data-[state=checked]:bg-ink-950" />
      </SwitchPrimitive.Root>
    </div>
  );
}

// Six boxes for a sign-in code: typing moves on, Backspace moves back, pasting fills them all,
// and the code is sent as soon as the sixth digit is in. A wrong code shakes the row.
export function OtpInput({ length = 6, onComplete, error, disabled, label, autoFocus = true }: { length?: number; onComplete: (code: string) => void; error?: boolean; disabled?: boolean; label: string; autoFocus?: boolean }) {
  const [digits, setDigits] = useState<string[]>(() => Array(length).fill(''));
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const set = (next: string[]) => {
    setDigits(next);
    if (next.every(Boolean)) onComplete(next.join(''));
  };
  const fill = (from: number, text: string) => {
    const chars = text.replace(/\D/g, '').slice(0, length - from).split('');
    if (!chars.length) return;
    const next = [...digits];
    chars.forEach((c, i) => (next[from + i] = c));
    refs.current[Math.min(length - 1, from + chars.length)]?.focus();
    set(next);
  };
  return (
    <div role="group" aria-label={label} className={cn('flex gap-2', error && 'animate-shake')}>
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          value={d}
          disabled={disabled}
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          maxLength={1}
          autoFocus={autoFocus && i === 0}
          aria-label={`${label} ${i + 1}`}
          aria-invalid={error || undefined}
          onChange={(e) => fill(i, e.target.value)}
          onPaste={(e) => {
            e.preventDefault();
            fill(0, e.clipboardData.getData('text'));
          }}
          onKeyDown={(e) => {
            if (e.key === 'Backspace' && !d && i > 0) {
              const next = [...digits];
              next[i - 1] = '';
              setDigits(next);
              refs.current[i - 1]?.focus();
            } else if (e.key === 'Backspace') {
              const next = [...digits];
              next[i] = '';
              setDigits(next);
            } else if (e.key === 'ArrowLeft') refs.current[i - 1]?.focus();
            else if (e.key === 'ArrowRight') refs.current[i + 1]?.focus();
          }}
          className={cn(control, 'h-14 w-12 px-0 text-center font-mono text-xl tabular-nums', d && 'border-accent/50')}
        />
      ))}
    </div>
  );
}

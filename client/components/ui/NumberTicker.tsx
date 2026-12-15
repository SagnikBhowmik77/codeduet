'use client';

import { useEffect, useRef } from 'react';
import { useLang } from '@/lib/i18n';
import { cn } from './Button';

// A number that counts up when it comes into view (or just appears, with reduced motion).
// Plain browser code, so the landing page does not download the animation library for it.
export function NumberTicker({ value, decimals = 0, className }: { value: number; decimals?: number; className?: string }) {
  const lang = useLang();
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(0);
  const locale = lang === 'hi' ? 'hi-IN' : 'en-IN';
  const fmt = (n: number) => new Intl.NumberFormat(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(n);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const nf = new Intl.NumberFormat(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    const set = (n: number) => {
      shown.current = n;
      el.textContent = nf.format(n);
    };
    set(shown.current);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return set(value);
    let frame = 0;
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      const from = shown.current;
      const start = performance.now();
      const step = (now: number) => {
        const t = Math.max(0, Math.min(1, (now - start) / 1100));
        set(t === 1 ? value : from + (value - from) * (1 - (1 - t) ** 4));
        if (t < 1) frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    });
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [value, decimals, locale]);
  return (
    <span className={cn('tabular-nums', className)}>
      {/* The effect writes this text; React must not put the starting value back on a re-render. */}
      <span ref={ref} aria-hidden="true" suppressHydrationWarning dangerouslySetInnerHTML={ZERO} />
      <span className="sr-only">{fmt(value)}</span>
    </span>
  );
}
// The same object every time, so a re-render leaves the counted number alone.
const ZERO = { __html: '0' };

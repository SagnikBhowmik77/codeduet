'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Progress } from '@/lib/api';
import { formatDuration } from '@/lib/format';
import { useLang, useT } from '@/lib/i18n';

// Activity heatmap (redesign, phase 3): one square per day for as many recent weeks as fit (16 to 52, then larger squares), darker for more
// time spent in sessions. One hue (sequential), a Less→More legend, a tooltip on hover, and the
// same facts as a plain list for screen readers.

const GAP = 3;
const MIN_STEP = 15;
const MAX_STEP = 34;
const LEFT = 30;
const TOP = 18;
const FILL = ['rgb(var(--ink-800))', 'rgb(var(--mentor) / 0.42)', 'rgb(var(--mentor) / 0.6)', 'rgb(var(--mentor) / 0.8)', 'rgb(var(--mentor))'];

const level = (minutes: number) => (minutes <= 0 ? 0 : minutes < 30 ? 1 : minutes < 60 ? 2 : minutes < 120 ? 3 : 4);
const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

type Day = { date: Date; key: string; sessions: number; minutes: number; future: boolean };

export function Heatmap({ data }: { data: Progress['heatmap'] }) {
  const t = useT();
  const lang = useLang();
  const locale = lang === 'hi' ? 'hi-IN' : undefined;
  const [tip, setTip] = useState<{ x: number; y: number; day: Day } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [{ weeks, step: STEP }, setSize] = useState({ weeks: 26, step: MIN_STEP });
  const CELL = STEP - GAP;
  // As many weeks as fit the card, up to a year; on wider cards the squares grow instead.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => {
      const room = el.clientWidth - LEFT - 8;
      const weeks = Math.max(16, Math.min(52, Math.floor(room / MIN_STEP)));
      setSize({ weeks, step: Math.max(MIN_STEP, Math.min(MAX_STEP, Math.floor((room / weeks) * 10) / 10)) });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { columns, months, total } = useMemo(() => {
    const by = new Map(data.map((d) => [d.date, d]));
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    // Weeks run Monday to Sunday; the last column is this week.
    const monday = new Date(today);
    monday.setDate(today.getDate() - ((today.getDay() + 6) % 7) - (weeks - 1) * 7);
    const cols: Day[][] = [];
    const labels: { col: number; text: string }[] = [];
    const sum = { sessions: 0, minutes: 0, days: 0 };
    for (let w = 0; w < weeks; w++) {
      const col: Day[] = [];
      for (let d = 0; d < 7; d++) {
        const date = new Date(monday);
        date.setDate(monday.getDate() + w * 7 + d);
        const k = key(date);
        const cell = by.get(k);
        const day = { date, key: k, sessions: cell?.sessions ?? 0, minutes: cell?.minutes ?? 0, future: date > today };
        if (day.sessions) {
          sum.sessions += day.sessions;
          sum.minutes += day.minutes;
          sum.days += 1;
        }
        col.push(day);
        if (date.getDate() === 1 || (w === 0 && d === 0)) labels.push({ col: w, text: date.toLocaleDateString(locale, { month: 'short' }) });
      }
      cols.push(col);
    }
    // Drop a label that would sit on top of the next one.
    const spaced = labels.filter((l, i) => i === labels.length - 1 || labels[i + 1].col - l.col >= 3);
    return { columns: cols, months: spaced, total: sum };
  }, [data, weeks, locale]);

  const width = LEFT + weeks * STEP;
  const height = TOP + 7 * STEP;
  const dayName = (d: Date) => d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' });
  const describe = (day: Day) => (day.sessions ? `${t(day.sessions === 1 ? '1 session' : '{0} sessions', String(day.sessions))}, ${formatDuration(day.minutes)}` : t('No sessions'));
  const rowLabels = [0, 2, 4].map((i) => ({ i, text: columns[columns.length - 1][i].date.toLocaleDateString(locale, { weekday: 'short' }) }));

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-ink-300">
        {total.sessions
          ? `${t(total.sessions === 1 ? '1 session' : '{0} sessions', String(total.sessions))} · ${t(total.days === 1 ? '1 day' : '{0} days', String(total.days))} · ${formatDuration(total.minutes)}, ${t('in the last {0} weeks', String(weeks))}`
          : t('No sessions in the last {0} weeks yet. Each day you meet lights up here.', String(weeks))}
      </p>
      <div ref={box} className="relative -mx-1 overflow-x-auto px-1 pb-1">
        <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} className="block max-w-none" role="img" aria-label={t('Activity for the last {0} weeks', String(weeks))} onPointerLeave={() => setTip(null)}>
          {months.map((m) => (
            <text key={`${m.col}-${m.text}`} x={LEFT + m.col * STEP} y={11} className="fill-ink-500 text-[10px]">
              {m.text}
            </text>
          ))}
          {rowLabels.map((r) => (
            <text key={r.i} x={0} y={TOP + r.i * STEP + CELL / 2 + 4} className="fill-ink-500 text-[10px]">
              {r.text}
            </text>
          ))}
          {columns.map((col, w) =>
            col.map((day, d) =>
              day.future ? null : (
                <rect
                  key={day.key}
                  x={LEFT + w * STEP}
                  y={TOP + d * STEP}
                  width={CELL}
                  height={CELL}
                  rx={3}
                  fill={FILL[level(day.minutes)]}
                  className="transition-[stroke] duration-fast"
                  stroke={tip?.day.key === day.key ? 'rgb(var(--ink-100))' : 'none'}
                  strokeWidth={1.5}
                  onPointerEnter={() => setTip({ x: LEFT + w * STEP + CELL / 2, y: TOP + d * STEP, day })}
                />
              ),
            ),
          )}
        </svg>
        {tip && (
          <div aria-hidden="true" className="pointer-events-none absolute z-tooltip -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-lg border border-line-strong bg-overlay px-2.5 py-1.5 text-xs shadow-float" style={{ left: tip.x + 4, top: tip.y - 6 }}>
            <span className="font-medium text-ink-100">{dayName(tip.day.date)}</span>
            <span className="text-ink-300"> · {describe(tip.day)}</span>
          </div>
        )}
      </div>
      <div className="flex items-center justify-end gap-1.5 text-xs text-ink-500" aria-hidden="true">
        {t('Less')}
        {FILL.map((f) => (
          <span key={f} className="size-3 rounded-[3px]" style={{ background: f }} />
        ))}
        {t('More')}
      </div>
      <ul className="sr-only">
        {columns.flat().filter((d) => d.sessions).map((d) => (
          <li key={d.key}>
            {dayName(d.date)}: {describe(d)}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Sessions and minutes per week for the last n weeks (oldest first), for the stat sparklines. */
export function weeklyTotals(data: Progress['heatmap'], n = 8) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const monday = new Date(today);
  monday.setDate(today.getDate() - ((today.getDay() + 6) % 7) - (n - 1) * 7);
  const weeks = Array.from({ length: n }, () => ({ sessions: 0, minutes: 0 }));
  for (const d of data) {
    const [y, m, day] = d.date.split('-').map(Number);
    const at = new Date(y, m - 1, day);
    const i = Math.floor((at.getTime() - monday.getTime()) / (7 * 86_400_000));
    if (i >= 0 && i < n) {
      weeks[i].sessions += d.sessions;
      weeks[i].minutes += d.minutes;
    }
  }
  return weeks;
}

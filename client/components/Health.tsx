'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { healthApi, type HealthDashboard, type HealthSample } from '@/lib/api';
import { FormError } from './AuthShell';
import { errorText } from './Progress';
import { useT } from '@/lib/i18n';
import { Button } from './ui/Button';
import { Card, Skeleton } from './ui/Data';
import { Select } from './ui/Field';

// Step 9K: the health and analytics dashboard (admin panel → Health). Tiles for right now, then
// one small chart per measure over the chosen period (one colour, no legend: each chart's title
// names what it shows), and call quality.

const MARK = 'rgb(var(--chart))'; // one hue per theme, each checked on its surface (globals.css)
const PERIODS = [
  { hours: 1, label: '1 hour' },
  { hours: 6, label: '6 hours' },
  { hours: 24, label: '24 hours' },
  { hours: 168, label: '7 days' },
  { hours: 720, label: '30 days' },
];

const clockTime = (iso: string, long: boolean) =>
  new Date(iso).toLocaleString(undefined, long ? { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' } : { hour: 'numeric', minute: '2-digit' });
const uptime = (s: number) => (s < 3600 ? `${Math.floor(s / 60)} min` : s < 86_400 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : `${Math.floor(s / 86_400)} d ${Math.floor((s % 86_400) / 3600)} h`);

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card className="flex flex-col gap-1.5 p-4">
      <p className="text-xs text-ink-300">{label}</p>
      <p className="text-2xl font-semibold leading-none tabular-nums tracking-display text-ink-100">{value}</p>
      {sub && <p className="text-xs text-ink-500">{sub}</p>}
    </Card>
  );
}

// A single-series line chart with a crosshair and a readout on hover (and keyboard: arrow keys).
function MiniChart({ title, unit, points, long, wide }: { title: string; unit: string; points: { at: string; v: number | null }[]; long: boolean; wide?: boolean }) {
  const tr = useT();
  const [hover, setHover] = useState<number | null>(null);
  // The drawing is as wide as its card (measured once it is on the page).
  const [W, setW] = useState(wide ? 500 : 320);
  const plot = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const el = plot.current;
    if (!el) return;
    const ro = new ResizeObserver(() => el.clientWidth && setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [points.length === 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const H = 96;
  const PAD = { l: 34, r: 8, t: 8, b: 18 };
  const vals = points.map((p) => p.v).filter((v): v is number => v !== null);
  const max = Math.max(1, ...vals);
  const top = niceCeil(max);
  const x = (i: number) => PAD.l + (points.length < 2 ? 0 : (i / (points.length - 1)) * (W - PAD.l - PAD.r));
  const y = (v: number) => PAD.t + (1 - v / top) * (H - PAD.t - PAD.b);
  // Gaps (no value) break the line instead of drawing to zero.
  const path = points.reduce((d, p, i) => (p.v === null ? d : `${d}${i && points[i - 1]?.v !== null ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`), '');
  const latest = [...points].reverse().find((p) => p.v !== null);
  const h = hover !== null ? points[hover] : null;

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.round(((px - PAD.l) / (W - PAD.l - PAD.r)) * (points.length - 1));
    setHover(Math.min(points.length - 1, Math.max(0, i)));
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (!points.length) return;
    if (e.key === 'ArrowLeft') setHover((v) => Math.max(0, (v ?? points.length) - 1));
    if (e.key === 'ArrowRight') setHover((v) => Math.min(points.length - 1, (v ?? -1) + 1));
    if (e.key === 'Escape') setHover(null);
  };

  return (
    <figure className="rounded-2xl border border-line bg-ink-900 p-4 shadow-highlight">
      <figcaption className="flex items-baseline justify-between gap-2">
        <span className="text-[13px] text-ink-300">{title}</span>
        <span className="text-sm font-semibold tabular-nums text-ink-100">{h ? `${h.v ?? '–'} ${unit}` : latest ? `${latest.v} ${unit}` : '–'}</span>
      </figcaption>
      <p className="h-4 text-[10px] text-ink-500">{h ? clockTime(h.at, long) : latest ? tr('latest') : ''}</p>
      {points.length === 0 ? (
        <p className="grid h-24 place-items-center text-[11px] text-ink-500">{tr("No data in this period yet")}</p>
      ) : (
        <svg
          ref={plot}
          viewBox={`0 0 ${W} ${H}`}
          className="h-24 w-full touch-none outline-none focus-visible:ring-1 focus-visible:ring-mentor"
          role="img"
          tabIndex={0}
          aria-label={tr("{0}: {1} points, highest {2} {3}, latest {4} {5}. Use the arrow keys to read values.", title, points.length, max, unit, latest?.v ?? 'none', unit)}
          onMouseMove={onMove}
          onMouseLeave={() => setHover(null)}
          onKeyDown={onKey}
          onBlur={() => setHover(null)}
        >
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line x1={PAD.l} x2={W - PAD.r} y1={y(top * f)} y2={y(top * f)} stroke="currentColor" className="text-ink-800" strokeWidth="1" />
              <text x={PAD.l - 4} y={y(top * f) + 3} textAnchor="end" className="fill-ink-500 text-[9px]">
                {fmt(top * f)}
              </text>
            </g>
          ))}
          <text x={PAD.l} y={H - 4} className="fill-ink-500 text-[9px]">
            {clockTime(points[0].at, long)}
          </text>
          <text x={W - PAD.r} y={H - 4} textAnchor="end" className="fill-ink-500 text-[9px]">
            {clockTime(points[points.length - 1].at, long)}
          </text>
          <path d={path} fill="none" stroke={MARK} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          {h && (
            <>
              <line x1={x(hover!)} x2={x(hover!)} y1={PAD.t} y2={H - PAD.b} stroke="currentColor" className="text-ink-500" strokeWidth="1" strokeDasharray="2 2" />
              {h.v !== null && <circle cx={x(hover!)} cy={y(h.v)} r="4" fill={MARK} stroke="rgb(var(--ink-950))" strokeWidth="2" />}
            </>
          )}
        </svg>
      )}
    </figure>
  );
}

function niceCeil(v: number) {
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}
const fmt = (v: number) => (v >= 1000 ? `${Math.round(v / 100) / 10}k` : Number.isInteger(v) ? String(v) : v.toFixed(1));

export function HealthPanel() {
  const tr = useT();
  const [hours, setHours] = useState(24);
  const [data, setData] = useState<HealthDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showTable, setShowTable] = useState(false);
  const load = useCallback(() => {
    healthApi.dashboard(hours).then(
      (d) => {
        setData(d);
        setError(null);
      },
      (e) => setError(errorText(e)),
    );
  }, [hours]);
  useEffect(() => {
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);

  const long = hours > 24;
  const series = useMemo(() => {
    const s: HealthSample[] = data?.samples ?? [];
    const pick = (f: (x: HealthSample) => number | null) => s.map((x) => ({ at: x.takenAt, v: f(x) }));
    return {
      sockets: pick((x) => x.sockets),
      sessions: pick((x) => x.liveSessions),
      calls: pick((x) => x.calls),
      latency: pick((x) => x.latencyP95Ms),
      requests: pick((x) => x.apiRequests),
      limited: pick((x) => x.rateLimited),
    };
  }, [data]);

  if (error) return <FormError message={tr(error)} />;
  if (!data) return <Skeleton className="h-64 rounded-2xl" aria-label={tr("Loading…")} />;
  const n = data.now;
  const q = data.quality;
  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-ink-500">{tr("Right now, refreshed every 30 seconds. Uptime")}{' '}{uptime(n.uptimeSec)} · {n.memoryMb}{' '}{tr("MB memory.")}</p>
        <Select value={hours} onChange={(e) => setHours(Number(e.target.value))} aria-label={tr("Period")} className="w-full sm:w-44">
          {PERIODS.map((p) => (
            <option key={p.hours} value={p.hours}>{tr("Last")}{' '}{tr(p.label)}
            </option>
          ))}
        </Select>
      </div>
      {!data.stored && <p className="text-xs text-amber-300">{tr("History is not being saved on this server: only the live numbers are shown.")}</p>}
      <div className="row-fill gap-3 [--col:9.5rem]">
        <Tile label={tr("Open connections")} value={String(n.sockets)} />
        <Tile label={tr("Live sessions")} value={String(n.liveSessions)} />
        <Tile label={tr("Calls")} value={String(n.calls)} sub={tr("{0} people", n.peopleInCalls)} />
        <Tile label={tr("Socket latency")} value={n.latencyP50Ms === null ? '–' : `${n.latencyP50Ms} ms`} sub={n.latencyP95Ms === null ? tr("no pings yet") : tr("p95 {0} ms", n.latencyP95Ms)} />
        <Tile label={tr("Requests this minute")} value={String(n.apiRequests)} sub={tr("{0} server errors", n.apiErrors)} />
        <Tile label={tr("Rate limited this minute")} value={String(n.rateLimited)} />
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <MiniChart title={tr("Open connections")} unit="" points={series.sockets} long={long} />
        <MiniChart title={tr("Live sessions")} unit="" points={series.sessions} long={long} />
        <MiniChart title={tr("Calls")} unit="" points={series.calls} long={long} />
        <MiniChart title={tr("Socket latency (p95)")} unit="ms" points={series.latency} long={long} />
        <MiniChart title={tr("API requests a minute")} unit="" points={series.requests} long={long} />
        <MiniChart title={tr("Rate-limited a minute")} unit="" points={series.limited} long={long} />
      </div>
      <Button variant="secondary" size="sm" aria-expanded={showTable} onClick={() => setShowTable((s) => !s)} className="self-start">
        {showTable ? tr("Hide the numbers") : tr("Show the numbers as a table")}
      </Button>
      {showTable && (
        <div className="max-h-72 overflow-auto rounded-2xl border border-line bg-ink-900" tabIndex={0} role="region" aria-label={tr("Show the numbers as a table")}>
          <table className="w-full text-xs tabular-nums">
            <thead className="sticky top-0 bg-ink-900 text-left text-ink-500">
              <tr>
                {['Time', 'Connections', 'Live sessions', 'Calls', 'Latency p50', 'Latency p95', 'Requests', 'Errors', 'Limited'].map((h) => (
                  <th key={h} className="px-2 py-1.5 font-normal">
                    {tr(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...data.samples].reverse().map((s) => (
                <tr key={s.takenAt} className="border-t border-line">
                  <td className="px-2 py-1">{clockTime(s.takenAt, long)}</td>
                  <td className="px-2 py-1">{s.sockets}</td>
                  <td className="px-2 py-1">{s.liveSessions}</td>
                  <td className="px-2 py-1">{s.calls}</td>
                  <td className="px-2 py-1">{s.latencyP50Ms ?? '–'}</td>
                  <td className="px-2 py-1">{s.latencyP95Ms ?? '–'}</td>
                  <td className="px-2 py-1">{s.apiRequests}</td>
                  <td className="px-2 py-1">{s.apiErrors}</td>
                  <td className="px-2 py-1">{s.rateLimited}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2 className="mt-3 text-lg font-semibold tracking-heading text-ink-100">{tr("Call quality")}</h2>
      <p className="-mt-4 text-sm text-ink-300">{tr("Measured by each person’s browser every 30 seconds while in a call.")}</p>
      <div className="row-fill gap-3 [--col:9.5rem]">
        <Tile label={tr("Calls measured")} value={String(q.calls)} sub={tr("{0} reports", q.reports)} />
        <Tile label={tr("Round trip")} value={q.avgRttMs === null ? '–' : `${q.avgRttMs} ms`} sub={q.p95RttMs === null ? undefined : tr("p95 {0} ms", q.p95RttMs)} />
        <Tile label={tr("Packets lost")} value={q.avgLossPct === null ? '–' : `${q.avgLossPct}%`} sub={tr("average")} />
        <Tile label={tr("Jitter")} value={q.avgJitterMs === null ? '–' : `${q.avgJitterMs} ms`} sub={tr("average")} />
        <Tile label={tr("Calls that went voice only")} value={String(q.callsWithVoiceOnly)} sub={q.voiceOnlyShare === null ? undefined : tr("{0}% of the time", q.voiceOnlyShare)} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <MiniChart title={tr("Average round trip by hour")} unit="ms" points={q.byHour.map((b) => ({ at: b.hour, v: b.avgRttMs }))} long wide />
        <MiniChart title={tr("Average packets lost by hour")} unit="%" points={q.byHour.map((b) => ({ at: b.hour, v: b.avgLossPct }))} long wide />
      </div>
      {n.callsNow.length > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-line bg-ink-900 p-4">
          <p className="mb-2 text-xs text-ink-300">{tr("Calls right now")}</p>
          <table className="w-full text-xs tabular-nums">
            <thead className="text-left text-ink-500">
              <tr>
                <th className="py-1 font-normal">{tr("Session")}</th>
                <th className="py-1 font-normal">{tr("People reporting")}</th>
                <th className="py-1 font-normal">{tr("Worst round trip")}</th>
                <th className="py-1 font-normal">{tr("Worst loss")}</th>
                <th className="py-1 font-normal">{tr("Voice only")}</th>
              </tr>
            </thead>
            <tbody>
              {n.callsNow.map((c) => (
                <tr key={c.sessionId} className="border-t border-line">
                  <td className="py-1 font-mono">{c.sessionId}</td>
                  <td className="py-1">{c.people}</td>
                  <td className="py-1">{c.worstRttMs}{' '}{tr("ms")}</td>
                  <td className="py-1">{c.worstLossPct}%</td>
                  <td className="py-1">{c.voiceOnly ? tr('yes') : tr('no')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

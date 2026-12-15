// The app-wide background, in layers (all decorative, aria-hidden, behind everything):
//   base     near-black with a soft radial lift (never flat)
//   aurora   two slow violet blobs at low opacity
//   grid     a dot grid that fades toward the edges
//   grain    film grain
//   gutters  on very wide screens, faint code fragments and blurred orbs beside centred pages (sign-in)
// The session room marks itself data-quiet-bg, which stops the motion (globals.css).

const FRAGMENTS = [
  { top: '18%', side: 'left', code: 'while (lo < hi) {\n  const mid = (lo + hi) >> 1;\n  if (ok(mid)) hi = mid;\n  else lo = mid + 1;\n}' },
  { top: '62%', side: 'left', code: 'def dfs(node):\n    seen.add(node)\n    for nxt in graph[node]:\n        if nxt not in seen:\n            dfs(nxt)' },
  { top: '30%', side: 'right', code: 'const seen = new Map();\nfor (const [i, x] of nums.entries()) {\n  if (seen.has(k - x)) return [seen.get(k - x), i];\n  seen.set(x, i);\n}' },
  { top: '72%', side: 'right', code: '# O(n) time, O(1) space\nleft, right = 0, len(s) - 1\nwhile left < right:\n    s[left], s[right] = s[right], s[left]' },
] as const;

// The same fragments beside the landing page's headline (1280px and wider), drawn as pictures.
export function HeroFragments() {
  const tops = [90, 420, 150, 450];
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 hidden xl:block">
      {FRAGMENTS.map((f, i) => (
        <svg key={i} width="300" height="120" className={`app-bg-motion absolute animate-float overflow-visible 2xl:scale-125 ${f.side === 'left' ? 'left-[4vw] origin-left -rotate-3' : 'right-[3vw] origin-right rotate-3'}`} style={{ top: tops[i], animationDelay: `${-i * 1.7}s` }}>
          {f.code.split('\n').map((line, n) => (
            <text key={n} x="0" y={14 + n * 20} xmlSpace="preserve" className="fill-ink-500/60 font-mono text-[12px]">
              {line}
            </text>
          ))}
        </svg>
      ))}
    </div>
  );
}

export function AppBackground({ variant = 'app' }: { variant?: 'app' | 'landing' }) {
  return (
    <div aria-hidden="true" className="app-bg pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_120%_80%_at_50%_-10%,rgb(var(--mentor)/0.10),transparent_55%),radial-gradient(ellipse_80%_60%_at_100%_100%,rgb(var(--student)/0.05),transparent_60%)]" />
      <div className="app-bg-motion absolute -left-[10%] -top-[20%] h-[60vmax] w-[60vmax] animate-aurora rounded-full bg-glow/[0.10] blur-[120px]" />
      <div className="app-bg-motion absolute -right-[15%] top-[30%] h-[45vmax] w-[45vmax] animate-aurora rounded-full bg-mentor/[0.06] blur-[120px] [animation-delay:-11s]" />
      <div className={`dot-grid absolute inset-0 ${variant === 'landing' ? 'opacity-100' : 'opacity-60'}`} />
      <div className="grain absolute inset-0 opacity-[0.035] mix-blend-overlay" />
      {/* Wide screens: something in the gutters, so 1920px never looks empty. */}
      <div className="app-bg-gutters absolute inset-0 hidden min-[1760px]:block">
        {FRAGMENTS.map((f, i) => (
          <pre
            key={i}
            className={`app-bg-motion absolute animate-float font-mono text-[11px] leading-relaxed text-ink-500/40 ${f.side === 'left' ? 'left-[2.5vw] -rotate-3' : 'right-[2.5vw] rotate-3'}`}
            style={{ top: f.top, animationDelay: `${-i * 1.7}s` }}
          >
            {f.code}
          </pre>
        ))}
        <div className="absolute left-[4vw] top-[45%] h-40 w-40 rounded-full bg-mentor/10 blur-3xl" />
        <div className="absolute right-[5vw] top-[12%] h-32 w-32 rounded-full bg-student/10 blur-3xl" />
      </div>
    </div>
  );
}

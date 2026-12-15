import Link from 'next/link';
import { Wordmark } from './Logo';

// The layout for 404, error and offline pages: the brand in the corner, a big animated mark on
// one side and plain words with a way back on the other. Text is passed in already translated,
// so it works from server pages (404) and client pages (error) alike.

export function SystemPage({ code, title, body, actions, links, linksLabel, art }: { code: string; title: string; body: string; actions: React.ReactNode; links?: { href: string; label: string }[]; linksLabel?: string; art: 'lost' | 'error' | 'offline' }) {
  return (
    <div data-wide-page className="relative flex min-h-dvh flex-col">
      <header className="flex h-16 items-center px-6 sm:px-10">
        <Link href="/" className="rounded-lg">
          <Wordmark />
        </Link>
      </header>
      <main id="main" tabIndex={-1} className="grid w-full flex-1 content-center items-center gap-8 px-6 pb-16 outline-none sm:px-10 lg:gap-12 2xl:px-32 lg:grid-cols-[1.1fr_1fr]">
        <div className="flex max-w-xl animate-fade-up flex-col gap-5">
          <p className="font-mono text-sm text-accent">{code}</p>
          <h1 className="text-4xl font-semibold leading-[1.05] tracking-display sm:text-5xl 2xl:text-6xl">{title}</h1>
          <p className="text-lg leading-relaxed text-ink-300">{body}</p>
          <div className="flex flex-wrap gap-3 pt-2">{actions}</div>
          {links && links.length > 0 && (
            <nav aria-label={linksLabel} className="flex flex-wrap gap-x-5 gap-y-2 border-t border-line pt-5 text-sm">
              {links.map((l) => (
                <Link key={l.href} href={l.href} className="text-ink-300 underline-offset-4 transition-colors duration-fast hover:text-ink-100 hover:underline">
                  {l.label} →
                </Link>
              ))}
            </nav>
          )}
        </div>
        <Art kind={art} />
      </main>
    </div>
  );
}

// A large version of the mark: on 404 the student's bracket has drifted off, on error it has
// a red cursor, offline it is dimmed with a dashed link between them.
function Art({ kind }: { kind: 'lost' | 'error' | 'offline' }) {
  return (
    <div aria-hidden="true" className="relative order-first mx-auto grid aspect-square w-full max-w-[220px] place-items-center lg:order-none lg:max-w-md 2xl:max-w-2xl">
      <div className="absolute inset-[12%] rounded-full bg-glow/20 blur-[80px]" />
      <div className="absolute inset-[18%] rounded-full border border-line" />
      <div className="absolute inset-[4%] rounded-full border border-dashed border-line" />
      <svg viewBox="0 0 200 200" className="relative w-3/4" fill="none">
        <path d="M78 50 30 100l48 50" stroke="rgb(var(--mentor))" strokeWidth="16" strokeLinecap="round" strokeLinejoin="round" opacity={kind === 'offline' ? 0.45 : 1} />
        <g className={kind === 'lost' ? 'origin-[150px_100px] animate-float' : ''}>
          <path d="m122 50 48 50-48 50" stroke="rgb(var(--student))" strokeWidth="16" strokeLinecap="round" strokeLinejoin="round" opacity={kind === 'offline' ? 0.45 : 1} transform={kind === 'lost' ? 'translate(18 -14) rotate(12 146 100)' : undefined} />
        </g>
        {kind === 'offline' ? <path d="M84 100h32" stroke="rgb(var(--ink-500))" strokeWidth="5" strokeLinecap="round" strokeDasharray="2 9" /> : <circle cx="100" cy="100" r="10" fill={kind === 'error' ? 'rgb(var(--red-300))' : 'rgb(var(--ink-100))'} className="animate-pulse" />}
      </svg>
    </div>
  );
}

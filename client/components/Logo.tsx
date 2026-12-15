import Link from 'next/link';

// The CodeDuet mark: two brackets facing each other, the mentor's violet "<" and the student's
// cyan ">", with the shared cursor between them. Drawn on a 32 grid so it stays crisp at 16px.
export function LogoMark({ size = 24, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true" className={className}>
      <path d="M12.5 8.5 5 16l7.5 7.5" stroke="rgb(var(--mentor))" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M19.5 8.5 27 16l-7.5 7.5" stroke="rgb(var(--student))" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="16" cy="16" r="2.4" fill="rgb(var(--ink-100))" />
    </svg>
  );
}

export function Wordmark({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 text-[17px] font-semibold tracking-[-0.03em] text-ink-100 ${className}`}>
      <LogoMark size={22} />
      <span>
        Code<span className="text-ink-300">Duet</span>
      </span>
    </span>
  );
}

export function Logo({ href = '/' }: { href?: string }) {
  return (
    <Link href={href} className="rounded-lg transition-opacity duration-fast ease-out hover:opacity-80">
      <Wordmark />
    </Link>
  );
}

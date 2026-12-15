import type { LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { DisplayMenu } from './Display';
import { Wordmark } from './Logo';
import { Button } from './ui/Button';
import { CONTACT_URL } from '@/lib/contact';
import { serverT } from '@/lib/server-i18n';

export type LegalSection = { icon: LucideIcon; title: string; points: string[] };

// The layout of the privacy and terms pages: short cards across the whole screen, so each topic
// can be found at a glance. The text is passed in English and translated here.
export async function LegalPage({ title, intro, sections, other }: { title: string; intro: string; sections: LegalSection[]; other: { href: string; label: string } }) {
  const t = await serverT();
  return (
    <div data-wide-page className="relative flex min-h-dvh flex-col">
      <header className="flex h-16 items-center justify-between px-5 sm:px-8 2xl:px-16">
        <Link href="/" className="rounded-lg">
          <Wordmark />
        </Link>
        <DisplayMenu />
      </header>
      <main id="main" tabIndex={-1} className="flex flex-1 flex-col gap-8 px-5 pb-12 pt-6 outline-none sm:px-8 2xl:px-16">
        <div className="flex flex-wrap items-end justify-between gap-5">
          <div className="flex max-w-3xl flex-col gap-3">
            <h1 className="text-4xl font-semibold tracking-display sm:text-5xl">{t(title)}</h1>
            <p className="text-lg leading-relaxed text-ink-300">{t(intro)}</p>
            <p className="text-sm text-ink-500">{t('Last updated 15 December 2026')}</p>
          </div>
          <div className="flex flex-wrap gap-3">
            {CONTACT_URL && (
              <Button asChild>
                <a href={CONTACT_URL}>{t('Contact us')}</a>
              </Button>
            )}
            <Button asChild variant="secondary">
              <Link href={other.href}>{t(other.label)}</Link>
            </Button>
          </div>
        </div>
        <div className={`grid flex-1 gap-4 sm:grid-cols-2 ${sections.length % 4 === 0 ? 'xl:grid-cols-4' : 'xl:grid-cols-3'}`}>
          {sections.map(({ icon: Icon, title: heading, points }) => (
            <section key={heading} className="card flex flex-col gap-4 p-6">
              <span className="grid size-10 place-items-center rounded-xl border border-line bg-ink-800 text-accent">
                <Icon className="size-5" aria-hidden="true" />
              </span>
              <h2 className="text-lg font-semibold tracking-heading">{t(heading)}</h2>
              <ul className="flex flex-col gap-2.5 text-[15px] leading-relaxed text-ink-300">
                {points.map((p) => (
                  <li key={p}>{t(p)}</li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </main>
    </div>
  );
}

import { serverT } from '@/lib/server-i18n';

// While a page loads: a skeleton in the shape of the app shell (sidebar, top bar, a header and
// cards), so nothing jumps when the real page arrives. Never a blank screen or a lone spinner.
// It lives in the (app) route group, around the pages that use the shell only: at the root it
// would also wrap the landing page, which then reaches the browser hidden behind it and paints late.
export default async function Loading() {
  const t = await serverT();
  const bar = 'skeleton block';
  return (
    <div className="min-h-dvh" aria-busy="true" aria-live="polite">
      <span className="sr-only">{t('Loading…')}</span>
      <aside aria-hidden="true" className="fixed inset-y-0 left-0 hidden w-[248px] flex-col gap-5 border-r border-line px-3 py-4 lg:flex">
        <span className={`${bar} ml-2 mt-1 h-6 w-32`} />
        <span className={`${bar} h-9 rounded-xl`} />
        {[0, 1, 2].map((g) => (
          <span key={g} className="flex flex-col gap-2 px-2 pt-2">
            <span className={`${bar} h-2.5 w-14`} />
            {Array.from({ length: g === 1 ? 5 : 3 }, (_, i) => (
              <span key={i} className={`${bar} h-6`} style={{ width: `${60 + ((i * 17) % 30)}%` }} />
            ))}
          </span>
        ))}
      </aside>
      <div className="lg:pl-[248px]" aria-hidden="true">
        <div className="flex h-14 items-center justify-end gap-2 border-b border-line px-6">
          <span className={`${bar} size-8 rounded-xl`} />
          <span className={`${bar} size-8 rounded-xl`} />
        </div>
        <div className="flex min-h-[calc(100dvh-3.5rem)] flex-col gap-8 px-4 py-8 sm:px-6 lg:px-8 lg:py-8 2xl:px-10">
          <span className="flex flex-col gap-3">
            <span className={`${bar} h-9 w-72 max-w-full`} />
            <span className={`${bar} h-4 w-[28rem] max-w-full`} />
          </span>
          <span className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className={`${bar} h-28 rounded-2xl`} />
            ))}
          </span>
          <span className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
            <span className={`${bar} h-72 rounded-2xl`} />
            <span className={`${bar} h-72 rounded-2xl`} />
          </span>
        </div>
      </div>
    </div>
  );
}

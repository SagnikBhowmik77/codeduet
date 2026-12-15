'use client';

import { ArrowLeft, FileDown, PenLine, Printer } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { downloadText, exportApi, type ApiError } from '@/lib/api';
import { Markdown } from '@/lib/markdown';
import { FormError } from './AuthShell';
import { errorText } from './Progress';
import { GistPanel } from './GithubTools';
import { useT } from '@/lib/i18n';
import { boardApi } from '@/lib/whiteboard';
import { Logo } from './Logo';
import { Button } from './ui/Button';
import { Card, Skeleton } from './ui/Data';

// Export a finished session (step 9H): the same Markdown the server writes, shown as a page.
// "Save as PDF" is the browser's own print dialog (pick "Save as PDF" there); the page prints on
// white with the buttons left out.

export function ExportView({ id }: { id: string }) {
  const tr = useT();
  const router = useRouter();
  const [doc, setDoc] = useState<{ markdown: string; filename: string; title: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Step 9N: the whiteboard as a picture (drawn here from the saved shapes), if anyone drew.
  const [board, setBoard] = useState<string | null>(null);
  useEffect(() => {
    boardApi
      .get(id)
      .then((els) => boardApi.svg(els))
      .then(setBoard)
      .catch(() => setBoard(null));
  }, [id]);
  useEffect(() => {
    exportApi
      .markdown(id)
      .then(setDoc)
      .catch((e: ApiError) => {
        if (e.status === 401) router.replace(`/login?next=/session/${id}/export`);
        else if (e.code === 'not_ended') setError('A session can be exported once it has ended.');
        else setError(errorText(e));
      });
  }, [id, router]);
  useEffect(() => {
    if (doc) document.title = `${doc.title} · Export · CodeDuet`;
  }, [doc]);

  return (
    <main id="main" tabIndex={-1} data-wide-page className="grid min-h-dvh outline-none xl:grid-cols-[380px_minmax(0,1fr)] print:block print:min-h-0">
      <style>{'@media print { html, body { background: #fff !important; color: #000 !important; } @page { margin: 16mm; } }'}</style>
      <div className="flex min-w-0 flex-col gap-6 border-line px-4 py-6 sm:px-6 xl:sticky xl:top-0 xl:h-dvh xl:overflow-y-auto xl:border-r xl:bg-ink-900/40 print:hidden">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Logo />
        <Button asChild variant="ghost" size="sm">
          <Link href={`/session/${id}`}>
            <ArrowLeft aria-hidden="true" />
            {tr('Back to the session')}
          </Link>
        </Button>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-4 xl:flex-col xl:items-stretch">
        <div>
          <p className="mb-1 text-xs font-medium uppercase tracking-[0.12em] text-accent">{tr('Export')}</p>
          <h1 className="text-2xl font-semibold tracking-display text-ink-100 sm:text-3xl">{tr('Take this session with you')}</h1>
          <p className="mt-1 text-[15px] text-ink-300">{tr('A clean page to print or save as PDF, or the same thing as Markdown.')}</p>
        </div>
        {doc && (
          <div className="flex flex-wrap gap-2 xl:flex-col">
            <Button onClick={() => window.print()}>
              <Printer aria-hidden="true" />
              {tr('Print or save as PDF')}
            </Button>
            <Button variant="secondary" onClick={() => downloadText(doc.filename, doc.markdown, 'text/markdown;charset=utf-8')}>
              <FileDown aria-hidden="true" />
              {tr('Download .md')}
            </Button>
            {board && (
              <Button variant="secondary" onClick={() => downloadText(doc.filename.replace(/\.md$/, '') + '-whiteboard.svg', board, 'image/svg+xml')}>
                <PenLine aria-hidden="true" />
                {tr('Download the whiteboard (.svg)')}
              </Button>
            )}
          </div>
        )}
      </div>
      <FormError message={tr(error)} />
      {doc && (
        <Card className="p-5">
          <GistPanel sessionId={id} />
        </Card>
      )}
      </div>
      <div className="min-w-0 px-4 pb-6 sm:px-6 xl:p-6 print:p-0">
      {!doc && !error && (
        <div role="status" aria-label={tr('Putting the export together…')}>
          <Skeleton className="h-[60vh] rounded-2xl xl:h-[calc(100dvh-3rem)]" />
        </div>
      )}
      {doc && (
        <article className="min-h-full rounded-2xl bg-white px-5 py-8 text-[15px] leading-relaxed text-black shadow-float sm:px-12 sm:py-12 2xl:px-24 print:rounded-none print:p-0 print:shadow-none">
          <Markdown text={doc.markdown} />
          {board && (
            <section aria-labelledby="export-board" className="mt-6 break-inside-avoid">
              <h2 id="export-board" className="mb-2 text-xl font-semibold">
                {tr('Whiteboard')}
              </h2>
              {/* Excalidraw's own SVG of the saved shapes; text in it is escaped by Excalidraw. */}
              <div role="img" aria-label={tr('The whiteboard at the end of the session')} className="[&_svg]:h-auto [&_svg]:max-w-full" dangerouslySetInnerHTML={{ __html: board }} />
            </section>
          )}
        </article>
      )}
      </div>
    </main>
  );
}

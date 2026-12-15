'use client';

import Link from 'next/link';
import { RotateCw } from 'lucide-react';
import { SystemPage } from '@/components/SystemPage';
import { Button } from '@/components/ui/Button';
import { useT } from '@/lib/i18n';

// A page broke while drawing itself. Say it plainly, offer a retry (which re-renders the page
// without a full reload) and a way home. The digest lets us find it in the server log.
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useT();
  return (
    <SystemPage
      art="error"
      code={error.digest ? t('Error · ref {0}', error.digest) : t('Something broke')}
      title={t('That one is on us')}
      body={t('This page hit a problem while loading. Trying again usually fixes it, and nothing you saved has been lost.')}
      actions={
        <>
          <Button size="lg" onClick={reset}>
            <RotateCw aria-hidden="true" />
            {t('Try again')}
          </Button>
          <Button asChild size="lg" variant="secondary">
            <Link href="/dashboard">{t('Go to your dashboard')}</Link>
          </Button>
        </>
      }
    />
  );
}

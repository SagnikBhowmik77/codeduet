import Link from 'next/link';
import { SystemPage } from '@/components/SystemPage';
import { Button } from '@/components/ui/Button';
import { serverT } from '@/lib/server-i18n';

export async function generateMetadata() {
  return { title: (await serverT())('Page not found · CodeDuet') };
}

// Any URL that leads nowhere: say so plainly, and offer the ways back.
export default async function NotFound() {
  const t = await serverT();
  return (
    <SystemPage
      art="lost"
      code="404"
      title={t('This page wandered off')}
      body={t('The link may be old, or the page has moved. Your sessions, code and messages are all where you left them.')}
      actions={
        <>
          <Button asChild size="lg">
            <Link href="/dashboard">{t('Go to your dashboard')}</Link>
          </Button>
          <Button asChild size="lg" variant="secondary">
            <Link href="/">{t('Back to the home page')}</Link>
          </Button>
        </>
      }
      linksLabel={t('Popular pages')}
      links={[
        { href: '/search', label: t('Search sessions') },
        { href: '/mentors', label: t('Find a mentor') },
        { href: '/homework', label: t('Homework') },
        { href: '/practice', label: t('Practice interview') },
      ]}
    />
  );
}

import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { ResourcesPage } from '@/components/Resources';
import { titled } from '@/lib/server-i18n';

export const generateMetadata = titled('Resources · CodeDuet');

export default async function Page() {
  // proxy.ts already redirects signed-out visitors; this is the second check.
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) redirect('/login?next=/resources');
  return <ResourcesPage />;
}

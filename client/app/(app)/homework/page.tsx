import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { HomeworkListPage } from '@/components/Homework';
import { titled } from '@/lib/server-i18n';

export const generateMetadata = titled('Homework · CodeDuet');

export default async function Page() {
  // proxy.ts already redirects signed-out visitors; this is the second check.
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) redirect('/login?next=/homework');
  return <HomeworkListPage />;
}

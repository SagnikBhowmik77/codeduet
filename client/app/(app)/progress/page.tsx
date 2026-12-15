import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { MyProgress } from '@/components/Progress';
import { titled } from '@/lib/server-i18n';

export const generateMetadata = titled('Progress · CodeDuet');

export default async function Page() {
  // proxy.ts already redirects signed-out visitors; this is the second check.
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) redirect('/login?next=/progress');
  return <MyProgress />;
}

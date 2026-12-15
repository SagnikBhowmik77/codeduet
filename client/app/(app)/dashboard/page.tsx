import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { Dashboard } from '@/components/Dashboard';
import { titled } from '@/lib/server-i18n';

export const generateMetadata = titled('Dashboard · CodeDuet');

export default async function DashboardPage() {
  // proxy.ts already redirects signed-out visitors; this is the second check.
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) redirect('/login?next=/dashboard');
  return <Dashboard />;
}

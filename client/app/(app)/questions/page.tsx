import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { QuestionBank } from '@/components/QuestionBank';
import { titled } from '@/lib/server-i18n';

export const generateMetadata = titled('Question bank · CodeDuet');

export default async function QuestionsPage() {
  // proxy.ts already redirects signed-out visitors; this is the second check.
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) redirect('/login?next=/questions');
  return <QuestionBank />;
}

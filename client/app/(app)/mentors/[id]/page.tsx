import { MentorPage } from '@/components/Mentors';
import { titled } from '@/lib/server-i18n';

export const generateMetadata = titled('Mentor · CodeDuet');

// Signed-out visitors are sent to log in by proxy.ts; the API decides what each person may see.
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <MentorPage id={id} />;
}

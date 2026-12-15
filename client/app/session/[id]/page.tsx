import { Room } from '@/components/Room';
import { titled } from '@/lib/server-i18n';

export const generateMetadata = titled('Session · CodeDuet');

// Signed-out visitors are sent to log in by proxy.ts; the API decides who may see the session.
export default async function SessionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Room id={id} />;
}

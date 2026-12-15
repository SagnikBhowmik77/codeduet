import { StudentProgress } from '@/components/Progress';
import { titled } from '@/lib/server-i18n';

export const generateMetadata = titled('Student progress · CodeDuet');

// Signed-out visitors are sent to log in by proxy.ts; the API decides what each person may see.
export default async function Page({ params }: { params: Promise<{ studentId: string }> }) {
  const { studentId } = await params;
  return <StudentProgress studentId={studentId} />;
}

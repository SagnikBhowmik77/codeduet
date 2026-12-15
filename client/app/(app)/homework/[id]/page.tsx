import { HomeworkPage } from '@/components/Homework';
import { titled } from '@/lib/server-i18n';

export const generateMetadata = titled('Homework · CodeDuet');

// Signed-out visitors are sent to log in by proxy.ts; the API decides who may see the homework.
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <HomeworkPage id={id} />;
}

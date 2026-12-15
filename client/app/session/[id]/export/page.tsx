import { ExportView } from '@/components/ExportView';
import { titled } from '@/lib/server-i18n';

export const generateMetadata = titled('Export session · CodeDuet');

// Signed-out visitors are sent to log in by proxy.ts; the API decides what each person may see.
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ExportView id={id} />;
}

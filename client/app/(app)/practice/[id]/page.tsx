import { AiInterviewPage } from '@/components/AiInterview';
import { titled } from '@/lib/server-i18n';

export const generateMetadata = titled('Practice interview · CodeDuet');

// Step 9R: one practice interview (the work, then the report).
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AiInterviewPage id={id} />;
}

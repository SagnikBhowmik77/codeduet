import { AiInterviewListPage } from '@/components/AiInterview';
import { titled } from '@/lib/server-i18n';

export const generateMetadata = titled('Practice interview · CodeDuet');

// Step 9R: practice interviews with the AI. Signed-out visitors are sent to log in by proxy.ts.
export default function Page() {
  return <AiInterviewListPage />;
}

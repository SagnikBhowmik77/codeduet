import { PracticeLibraryPage } from '@/components/AiInterview';
import { titled } from '@/lib/server-i18n';

export const generateMetadata = titled('Practise with tests · CodeDuet');

// Redesign phase 5: practice problems with tests, for when the AI interviewer is not available.
export default function Page() {
  return <PracticeLibraryPage />;
}

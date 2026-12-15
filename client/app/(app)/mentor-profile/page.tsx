import { MentorSettings } from '@/components/MentorSettings';
import { titled } from '@/lib/server-i18n';

export const generateMetadata = titled('Your mentor page · CodeDuet');

// Signed-out visitors are sent to log in by proxy.ts.
export default function Page() {
  return <MentorSettings />;
}

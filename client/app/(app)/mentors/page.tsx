import { MentorDiscovery } from '@/components/Mentors';
import { titled } from '@/lib/server-i18n';

export const generateMetadata = titled('Find a mentor · CodeDuet');

// Signed-out visitors are sent to log in by proxy.ts.
export default function Page() {
  return <MentorDiscovery />;
}

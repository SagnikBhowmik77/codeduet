import { Leaderboard } from '@/components/Mentors';
import { titled } from '@/lib/server-i18n';

export const generateMetadata = titled('Leaderboard · CodeDuet');

// Signed-out visitors are sent to log in by proxy.ts.
export default function Page() {
  return <Leaderboard />;
}

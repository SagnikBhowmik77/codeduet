import { NotificationsPage } from '@/components/Notifications';
import { titled } from '@/lib/server-i18n';

export const generateMetadata = titled('Notifications · CodeDuet');

// Signed-out visitors are sent to log in by proxy.ts.
export default function Page() {
  return <NotificationsPage />;
}

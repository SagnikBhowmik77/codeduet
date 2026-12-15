import { SettingsPage } from '@/components/Settings';
import { titled } from '@/lib/server-i18n';

export const generateMetadata = titled('Settings · CodeDuet');

// Signed-out visitors are sent to log in by proxy.ts.
export default function Page() {
  return <SettingsPage />;
}

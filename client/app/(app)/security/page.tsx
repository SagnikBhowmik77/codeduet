import { SecurityPage } from '@/components/TwoStep';
import { titled } from '@/lib/server-i18n';

export const generateMetadata = titled('Security · CodeDuet');

// Step 9Q: two-step sign-in settings. Signed-out visitors are sent to log in by proxy.ts.
export default function Page() {
  return <SecurityPage />;
}

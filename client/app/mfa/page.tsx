import { TwoStepPage } from '@/components/TwoStep';
import { titled } from '@/lib/server-i18n';

export const generateMetadata = titled('Enter your code · CodeDuet');

// Step 9Q: the code after the password. Signed-out visitors are sent to log in by proxy.ts.
export default function Page() {
  return <TwoStepPage />;
}

import { AdminPanel } from '@/components/Safety';
import { titled } from '@/lib/server-i18n';

export const generateMetadata = titled('Admin · CodeDuet');

// Signed-out visitors are sent to log in by proxy.ts; the API decides who is an admin.
export default function Page() {
  return <AdminPanel />;
}

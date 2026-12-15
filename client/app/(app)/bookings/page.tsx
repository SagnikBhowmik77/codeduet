import { BookingsPage } from '@/components/Bookings';
import { titled } from '@/lib/server-i18n';

export const generateMetadata = titled('Bookings · CodeDuet');

// Signed-out visitors are sent to log in by proxy.ts.
export default function Page() {
  return <BookingsPage />;
}

import { DesignSystemPage } from '@/components/DesignSystem';
import { titled } from '@/lib/server-i18n';

export const generateMetadata = titled('Design system · CodeDuet');

// The design system, open to anyone with the link (no sign-in), for reviewing the visual language.
export default function Page() {
  return <DesignSystemPage />;
}

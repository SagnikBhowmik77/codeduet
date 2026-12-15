import { Invite } from '@/components/Invite';
import { titled } from '@/lib/server-i18n';

export const generateMetadata = titled('Session invite · CodeDuet');

// proxy.ts sends signed-out visitors to /login?next=/s/<code> and back here afterwards.
export default async function InvitePage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <Invite code={code} />;
}

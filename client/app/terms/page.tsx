import { CircleAlert, Code2, HandHeart, KeyRound, RefreshCw, Sparkles } from 'lucide-react';
import { LegalPage } from '@/components/LegalPage';
import { titled } from '@/lib/server-i18n';

export const generateMetadata = titled('Terms · CodeDuet');

export default function Page() {
  return (
    <LegalPage
      title="Terms"
      intro="The short rules for using CodeDuet. By making an account or joining a session, you agree to them."
      other={{ href: '/privacy', label: 'Read the privacy page' }}
      sections={[
        { icon: KeyRound, title: 'Your account', points: ['Use your real details and keep your password to yourself.', 'You are responsible for what happens in your account.'] },
        { icon: HandHeart, title: 'Be kind and fair', points: ['No harassment, hate, spam or sharing what is not yours to share.', 'Don’t record someone without their permission.', 'Don’t try to break the service or get into other people’s sessions.', 'Accounts that break these rules can be suspended.'] },
        { icon: Code2, title: 'Your work stays yours', points: ['The code, notes and files you make belong to you.', 'You let CodeDuet store them and show them to the other person in your session.'] },
        { icon: Sparkles, title: 'AI can be wrong', points: ['Hints, recaps and scores from AI are there to help you learn. Check anything important.'] },
        { icon: CircleAlert, title: 'No guarantees', points: ['CodeDuet is offered as it is. It can be down or lose data, so keep a copy of work that matters.', 'Mentors are independent people. CodeDuet does not check their qualifications.'] },
        { icon: RefreshCw, title: 'Changes', points: ['These terms can change. The date at the top shows the latest version.'] },
      ]}
    />
  );
}

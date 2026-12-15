import { Cookie, Database, Eye, Server, Sparkles, UserCog, Video, Captions } from 'lucide-react';
import { LegalPage } from '@/components/LegalPage';
import { titled } from '@/lib/server-i18n';

export const generateMetadata = titled('Privacy · CodeDuet');

// Plain words about what the app really does with data. If a feature changes what is stored or
// where it is sent, change this page with it.
export default function Page() {
  return (
    <LegalPage
      title="Privacy"
      intro="What CodeDuet keeps, who can see it, and which other services help to run it."
      other={{ href: '/terms', label: 'Read the terms' }}
      sections={[
        { icon: Database, title: 'What we keep', points: ['Your name, email address, role and what you add to your profile.', 'From sessions: the code and its history, chat, files, the whiteboard and notes.', 'Homework, bookings, snippets, ratings, practice results and reports.'] },
        { icon: Eye, title: 'Who can see it', points: ['A session opens only for its mentor and its student.', 'Mentors who list themselves show their name, bio, skills and reviews to people who are signed in.', 'Admins see accounts, reports and a log of admin actions.'] },
        { icon: Video, title: 'Video calls', points: ['Video and audio go straight between the two browsers. We never record them.', 'Google’s public connection servers help the browsers find each other, so they see your IP address.', 'We keep call quality numbers, such as delay, for 30 days.'] },
        { icon: Captions, title: 'Live captions', points: ['Captions are off until you turn them on. The text is then kept as the session’s transcript.', 'Your browser turns speech into text. Some browsers, such as Chrome, send the audio to their maker to do it.'] },
        { icon: Sparkles, title: 'AI features', points: ['Hints, recaps and practice interviews send the code, chat or transcript they need to Google Gemini.', 'Searching past sessions sends their text to Gemini, so it can be searched by meaning.', 'If you don’t use these features, we send nothing to Gemini.'] },
        { icon: Server, title: 'Services we use', points: ['Supabase: accounts, the database and files.', 'Google Gemini: AI features.', 'Brevo: emails.', 'Your browser’s push service: notifications, if you turn them on.', 'GitHub: only if you link your account.'] },
        { icon: Cookie, title: 'Cookies', points: ['Cookies keep you signed in and remember your theme and language.', 'There are no advertising or tracking cookies.'] },
        { icon: UserCog, title: 'Your choices', points: ['Change your profile, emails and notifications in Settings at any time.', 'Block or report someone from a session or their mentor page.', 'There is no delete button yet. To have your account and its data removed, ask the person who runs this site.'] },
      ]}
    />
  );
}

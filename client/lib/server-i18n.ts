import { cookies, headers } from 'next/headers';
import { translator } from './hi';
import { LANG_COOKIE, parseLang } from './prefs';

// Step 9L: the translator for server-rendered text (page titles, the landing page), in the
// language this device chose.
export async function serverT() {
  const lang = parseLang((await cookies()).get(LANG_COOKIE)?.value, (await headers()).get('accept-language'));
  return translator(lang);
}

// For a page's <title>: export const generateMetadata = titled('Bookings · CodeDuet');
export const titled = (title: string) => async () => ({ title: (await serverT())(title) });

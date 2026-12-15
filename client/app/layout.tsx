import type { Metadata, Viewport } from 'next';
import { cookies, headers } from 'next/headers';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import { HI } from '@/lib/hi';
import { I18nProvider } from '@/lib/i18n';
import { SkipLink } from '@/components/Display';
import { ServerWaking } from '@/components/ServerWaking';
import { ServiceWorkerSetup } from '@/components/ServiceWorkerSetup';
import { AppBackground } from '@/components/ui/AppBackground';
import { Toaster } from '@/components/ui/RootClient';
import { splashLinks } from '@/lib/splash';
import { LANG_COOKIE, parseLang, parseTheme, THEME_COOKIE } from '@/lib/prefs';
import './globals.css';

export const metadata: Metadata = {
  title: 'CodeDuet: 1-on-1 live coding mentorship',
  description: 'A mentor and a student in one room: shared code editor, video call and chat.',
  // Step 9P: installable (app/manifest.ts); iOS reads these instead.
  applicationName: 'CodeDuet',
  appleWebApp: { capable: true, title: 'CodeDuet', statusBarStyle: 'black-translucent', startupImage: splashLinks() },
  icons: { icon: [{ url: '/icon.svg', type: 'image/svg+xml' }, { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }], apple: [{ url: '/icons/apple-180.png', sizes: '180x180' }] },
  // Share previews need absolute URLs: the deployed address (Vercel gives it to the build), or
  // this machine in development. NEXT_PUBLIC_SITE_URL overrides it.
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : 'http://localhost:5250')),
  openGraph: { type: 'website', siteName: 'CodeDuet', title: 'CodeDuet: 1-on-1 live coding mentorship', description: 'One mentor. One student. One screen. Live code, video and chat in one private session.' },
  twitter: { card: 'summary_large_image' },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: dark)', color: '#07080c' },
    { media: '(prefers-color-scheme: light)', color: '#f4f4f8' },
  ],
};

// Step 9L: theme and language come from this device's cookies, so the first paint is right.
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const jar = await cookies();
  const theme = parseTheme(jar.get(THEME_COOKIE)?.value);
  const lang = parseLang(jar.get(LANG_COOKIE)?.value, (await headers()).get('accept-language'));
  return (
    <html lang={lang} data-theme={theme === 'system' ? undefined : theme} className={`${GeistSans.variable} ${GeistMono.variable}`} suppressHydrationWarning>
      <body className="min-h-dvh font-sans">
        <I18nProvider lang={lang} dict={lang === 'hi' ? HI : null}>
          <SkipLink />
          <AppBackground />
          <ServiceWorkerSetup />
          {children}
          <ServerWaking />
          <Toaster />
        </I18nProvider>
      </body>
    </html>
  );
}

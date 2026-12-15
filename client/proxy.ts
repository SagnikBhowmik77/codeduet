import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

// Pages that need a signed-in person, and pages only for people who are signed out.
const PROTECTED = ['/dashboard', '/s/', '/session', '/questions', '/progress', '/snippets', '/resources', '/homework', '/practice', '/search', '/calendar', '/mentors', '/mentor-profile', '/bookings', '/leaderboard', '/notifications', '/safety', '/admin', '/security', '/settings', '/mfa', '/welcome'];
const SIGNED_OUT_ONLY = ['/login', '/signup', '/forgot-password'];

// Runs before each page: refreshes the Supabase session cookie and redirects by sign-in state.
// The API still checks the token on every request; this is only the page-level guard.
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      // Supabase records the device of whoever refreshes the session; that is this server, so
      // pass on the visitor's browser (shown under Recent sign-ins), not "node".
      global: { headers: { 'user-agent': request.headers.get('user-agent') ?? '' } },
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (list) => {
          list.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    },
  );

  // getClaims checks the token's signature (refreshing it first if it has expired).
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);
  const path = request.nextUrl.pathname;

  if (!signedIn && PROTECTED.some((p) => path === p || path.startsWith(p.endsWith('/') ? p : `${p}/`))) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.search = `?next=${encodeURIComponent(path + request.nextUrl.search)}`;
    return redirectWithCookies(url, response);
  }
  // Step 9Q: someone with an authenticator app who has not entered its code yet goes to /mfa first.
  // (Read from the session; the API checks again on every request.)
  const isProtected = PROTECTED.some((p) => path === p || path.startsWith(p.endsWith('/') ? p : `${p}/`));
  if (signedIn && isProtected && path !== '/mfa' && data?.claims?.aal !== 'aal2') {
    const { data: level } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (level?.nextLevel === 'aal2' && level.currentLevel !== 'aal2') {
      const url = request.nextUrl.clone();
      url.pathname = '/mfa';
      url.search = `?next=${encodeURIComponent(path + request.nextUrl.search)}`;
      return redirectWithCookies(url, response);
    }
  }
  if (signedIn && SIGNED_OUT_ONLY.includes(path)) {
    const url = request.nextUrl.clone();
    url.pathname = '/dashboard';
    url.search = '';
    return redirectWithCookies(url, response);
  }
  return response;
}

// A redirect must carry any refreshed session cookies, or the person gets signed out.
function redirectWithCookies(url: URL, from: NextResponse) {
  const redirect = NextResponse.redirect(url);
  from.cookies.getAll().forEach((c) => redirect.cookies.set(c));
  return redirect;
}

export const config = {
  // Every page except static files and images (opening the editor alone loads dozens of files).
  matcher: ['/((?!_next/static|_next/image|monaco/|pyodide/|ruff/|excalidraw/|media/|runners/|sw\\.js$|offline\\.html$|manifest\\.webmanifest$|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)'],
};

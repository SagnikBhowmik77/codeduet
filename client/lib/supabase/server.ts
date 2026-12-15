import { createServerClient } from '@supabase/ssr';
import { cookies, headers } from 'next/headers';

// Supabase client for server components and route handlers, reading the session cookie.
// It passes on the visitor's browser, as proxy.ts does, so a refresh made here is not "node".
export async function createClient() {
  const cookieStore = await cookies();
  const ua = (await headers()).get('user-agent') ?? '';
  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    global: { headers: { 'user-agent': ua } },
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (list) => {
        try {
          list.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // Server components cannot set cookies; proxy.ts refreshes the session instead.
        }
      },
    },
  });
}

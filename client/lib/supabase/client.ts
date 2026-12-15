import { createBrowserClient } from '@supabase/ssr';

// Browser-side Supabase client (publishable key only). Sessions live in cookies so the
// server components and proxy.ts can see who is signed in too.
export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  );
}

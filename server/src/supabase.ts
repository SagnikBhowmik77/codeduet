import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Config } from './config.ts';

// Server-side Supabase client with the secret (service-role) key: bypasses RLS, so every route
// that uses it must do its own authorization checks first. Never expose it to the browser.
export function createAdminClient(config: Config): SupabaseClient | null {
  const { url, serviceRoleKey } = config.supabase;
  if (!url || !serviceRoleKey) return null;
  return createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

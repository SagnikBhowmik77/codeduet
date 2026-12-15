// Where the Express API lives, and its public health check. Apart from lib/api.ts (which
// re-exports both) so public pages can use them without downloading the Supabase client.

// Set NEXT_PUBLIC_API_URL on Vercel.
export const API_URL = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8780').replace(/\/+$/, '');

export type Health = { ok: boolean; service: string; time: string; supabase: boolean };

export async function getHealth(signal?: AbortSignal): Promise<Health> {
  const res = await fetch(`${API_URL}/api/health`, { signal, cache: 'no-store' });
  if (!res.ok) throw new Error(`API answered ${res.status}`);
  return res.json();
}

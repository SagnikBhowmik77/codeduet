import { Landing, type LandingStats } from '@/components/landing/Landing';
import { API_URL } from '@/lib/api-url';

// The landing page. The real numbers are read here, on the server, and kept for 5 minutes. The
// page does not wait for them: it is sent at once (awaiting here would hold it behind the loading
// skeleton until the numbers came), and only the parts that show them wait, never over 1.5 s.
async function stats(): Promise<LandingStats> {
  try {
    const res = await fetch(`${API_URL}/api/stats`, { next: { revalidate: 300 }, signal: AbortSignal.timeout(1500) });
    if (!res.ok) return null;
    return (await res.json()) as LandingStats;
  } catch {
    return null;
  }
}

export default function Home() {
  return <Landing stats={stats()} />;
}

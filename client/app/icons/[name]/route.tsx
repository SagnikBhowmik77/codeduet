import { ImageResponse } from 'next/og';
import { SPLASH, splashName } from '@/lib/splash';

// Step 9P: the app icons, drawn here instead of kept as image files: the CodeDuet mark on the
// app's dark background (redesign: the two brackets replaced the two circles).
//   icon-192.png, icon-512.png   rounded tile (manifest "any")
//   maskable-512.png             full bleed, the mark inside the safe zone (Android crops it)
//   apple-180.png                full bleed (iOS rounds it itself)
//   badge-96.png                 white outline on transparent (Android's status bar)

const ICONS = {
  'icon-192.png': { size: 192, kind: 'tile' },
  'icon-512.png': { size: 512, kind: 'tile' },
  'maskable-512.png': { size: 512, kind: 'maskable' },
  'apple-180.png': { size: 180, kind: 'full' },
  'badge-96.png': { size: 96, kind: 'badge' },
} as const;
type Name = keyof typeof ICONS;

export const dynamic = 'force-static';
export function generateStaticParams() {
  return [...Object.keys(ICONS), ...SPLASH.map(splashName)].map((name) => ({ name }));
}

// Phase 5: the iPhone and iPad splash screens (lib/splash.ts): the mark and the name, centred.
function splash(name: string) {
  const s = SPLASH.find((x) => splashName(x) === name);
  if (!s) return null;
  const [width, height] = s;
  const mark = Math.round(width * 0.24);
  return new ImageResponse(
    (
      <div style={{ width, height, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: DARK }}>
        <Mark size={mark} badge={false} />
        <div style={{ marginTop: Math.round(mark * 0.18), fontSize: Math.round(width * 0.06), fontWeight: 600, color: '#EDEFF5', letterSpacing: -1 }}>CodeDuet</div>
      </div>
    ),
    { width, height, headers: { 'cache-control': 'public, max-age=86400' } },
  );
}

const VIOLET = '#8B7BFF';
const CYAN = '#35C8E0';
const DARK = '#07080C';

// The CodeDuet mark (components/Logo.tsx): the mentor's violet "<", the student's cyan ">", and
// the shared cursor between them. The badge is all white on transparent.
function Mark({ size, badge }: { size: number; badge: boolean }) {
  const [l, rr, dot] = badge ? ['white', 'white', 'white'] : [VIOLET, CYAN, '#EDEFF5'];
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <path d="M12.5 8.5 5 16l7.5 7.5" stroke={l} strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M19.5 8.5 27 16l-7.5 7.5" stroke={rr} strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="16" cy="16" r="2.4" fill={dot} />
    </svg>
  );
}

export async function GET(_req: Request, ctx: { params: Promise<{ name: string }> }) {
  const { name } = await ctx.params;
  const icon = ICONS[name as Name];
  if (!icon) return splash(name) ?? new Response('Not found', { status: 404 });
  const { size, kind } = icon;
  const inner = kind === 'maskable' ? Math.round(size * 0.72) : Math.round(size * 0.86);
  return new ImageResponse(
    (
      <div
        style={{
          width: size,
          height: size,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: kind === 'badge' ? 'transparent' : DARK,
          borderRadius: kind === 'tile' ? Math.round(size * 0.22) : 0,
        }}
      >
        <Mark size={inner} badge={kind === 'badge'} />
      </div>
    ),
    { width: size, height: size, headers: { 'cache-control': 'public, max-age=86400' } },
  );
}

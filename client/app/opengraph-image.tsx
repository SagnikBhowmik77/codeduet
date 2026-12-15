import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';

// The share image (Open Graph and Twitter) for every page: the mark, the line, and a small
// picture of a session: a code window with both people's cursors. Drawn here, not kept as a file.
export const alt = 'CodeDuet: one mentor, one student, one screen';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

const FONTS = join(process.cwd(), 'node_modules/geist/dist/fonts');
const VIOLET = '#8B7BFF';
const CYAN = '#35C8E0';
const INK = '#EDEFF5';
const MUTED = '#A9AFBE';

const LINES: { t: string; c: string }[][] = [
  [{ t: 'def ', c: VIOLET }, { t: 'two_sum', c: INK }, { t: '(nums, k):', c: MUTED }],
  [{ t: '    seen = {}', c: MUTED }],
  [{ t: '    for ', c: VIOLET }, { t: 'i, x ', c: INK }, { t: 'in ', c: VIOLET }, { t: 'enumerate(nums):', c: MUTED }],
  [{ t: '        if ', c: VIOLET }, { t: 'k - x ', c: INK }, { t: 'in ', c: VIOLET }, { t: 'seen:', c: MUTED }],
  [{ t: '            return ', c: VIOLET }, { t: '[seen[k - x], i]', c: INK }],
  [{ t: '        seen[x] = i', c: MUTED }],
];

export default async function Image() {
  const [regular, semibold, mono] = await Promise.all([
    readFile(join(FONTS, 'geist-sans/Geist-Regular.ttf')),
    readFile(join(FONTS, 'geist-sans/Geist-SemiBold.ttf')),
    readFile(join(FONTS, 'geist-mono/GeistMono-Regular.ttf')),
  ]);
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', backgroundColor: '#07080C', backgroundImage: 'radial-gradient(ellipse 60% 85% at 18% 8%, rgba(123,104,255,0.28), rgba(123,104,255,0) 100%), radial-gradient(ellipse 45% 60% at 92% 100%, rgba(53,200,224,0.13), rgba(53,200,224,0) 100%)', fontFamily: 'Geist', position: 'relative', overflow: 'hidden' }}>
        <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '64px 0 64px 72px', width: 600 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <svg width="44" height="44" viewBox="0 0 32 32" fill="none">
              <path d="M12.5 8.5 5 16l7.5 7.5" stroke={VIOLET} strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M19.5 8.5 27 16l-7.5 7.5" stroke={CYAN} strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="16" cy="16" r="2.4" fill={INK} />
            </svg>
            <div style={{ display: 'flex', fontSize: 32, fontWeight: 600, letterSpacing: '-0.03em', color: INK }}>
              Code<span style={{ color: MUTED }}>Duet</span>
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            <div style={{ display: 'flex', flexDirection: 'column', fontSize: 66, fontWeight: 600, letterSpacing: '-0.045em', lineHeight: 1.04, color: INK }}>
              <span>One mentor.</span>
              <span>One student.</span>
              <span style={{ color: VIOLET }}>One screen.</span>
            </div>
            <div style={{ fontSize: 24, lineHeight: 1.45, color: MUTED, maxWidth: 430 }}>Live code, video and chat in one private session.</div>
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', position: 'absolute', right: 56, top: 120, width: 520, borderRadius: 18, border: '1px solid rgba(255,255,255,0.10)', background: 'rgba(13,15,21,0.92)', boxShadow: '0 30px 80px -20px rgba(0,0,0,0.8)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '14px 18px', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
            {[0, 1, 2].map((i) => (
              <div key={i} style={{ width: 11, height: 11, borderRadius: 11, background: 'rgba(255,255,255,0.14)' }} />
            ))}
            <div style={{ marginLeft: 12, fontFamily: 'Geist Mono', fontSize: 15, color: MUTED }}>two_sum.py</div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', padding: '18px 20px 24px', fontFamily: 'Geist Mono', fontSize: 19, lineHeight: 1.7 }}>
            {LINES.map((line, i) => (
              <div key={i} style={{ display: 'flex', whiteSpace: 'pre', position: 'relative' }}>
                <span style={{ width: 34, color: 'rgba(169,175,190,0.45)' }}>{i + 1}</span>
                {line.map((p, j) => (
                  <span key={j} style={{ color: p.c }}>
                    {p.t}
                  </span>
                ))}
                {i === 3 && <div style={{ width: 2, height: 26, marginLeft: 2, background: CYAN }} />}
                {i === 4 && <div style={{ width: 2, height: 26, marginLeft: 2, background: VIOLET }} />}
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 10, padding: '0 20px 20px' }}>
            <div style={{ display: 'flex', padding: '5px 12px', borderRadius: 999, background: 'rgba(139,123,255,0.16)', color: VIOLET, fontSize: 15 }}>Mentor</div>
            <div style={{ display: 'flex', padding: '5px 12px', borderRadius: 999, background: 'rgba(53,200,224,0.14)', color: CYAN, fontSize: 15 }}>Student</div>
          </div>
        </div>
      </div>
    ),
    {
      ...size,
      fonts: [
        { name: 'Geist', data: regular, weight: 400 },
        { name: 'Geist', data: semibold, weight: 600 },
        { name: 'Geist Mono', data: mono, weight: 400 },
      ],
    },
  );
}

'use client';

// The last resort: the root layout itself failed, so no theme, fonts or translations are loaded.
// Plain inline styles in the dark palette, both languages side by side, and a reload button.
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: '100dvh', display: 'grid', placeItems: 'center', background: '#07080C', color: '#EDEFF5', fontFamily: 'system-ui, sans-serif', padding: 24 }}>
        <main style={{ maxWidth: 480, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <svg width="56" height="56" viewBox="0 0 32 32" fill="none" aria-hidden="true">
            <path d="M12.5 8.5 5 16l7.5 7.5" stroke="#8B7BFF" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M19.5 8.5 27 16l-7.5 7.5" stroke="#35C8E0" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="16" cy="16" r="2.4" fill="#FCA5A5" />
          </svg>
          <h1 style={{ fontSize: 32, lineHeight: 1.1, margin: 0, letterSpacing: '-0.02em' }}>CodeDuet couldn’t start</h1>
          <p style={{ margin: 0, color: '#A9AFBE', lineHeight: 1.6 }}>Something went wrong while loading the app. Reloading usually fixes it, and nothing you saved has been lost.</p>
          <p lang="hi" style={{ margin: 0, color: '#A9AFBE', lineHeight: 1.6 }}>ऐप लोड होते समय कुछ गड़बड़ हुई। दोबारा लोड करने से अक्सर ठीक हो जाता है, और आपका सहेजा कुछ भी नहीं खोया है।</p>
          <button type="button" onClick={() => reset()} style={{ alignSelf: 'flex-start', marginTop: 8, height: 44, padding: '0 20px', borderRadius: 12, border: 0, background: '#8B7BFF', color: '#07080C', fontWeight: 600, fontSize: 15, cursor: 'pointer' }}>
            Reload · फिर से लोड करें
          </button>
        </main>
      </body>
    </html>
  );
}

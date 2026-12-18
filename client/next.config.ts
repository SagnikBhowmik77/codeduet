import type { NextConfig } from 'next';

// On every response. The camera, microphone and screen sharing are for this site only, and no
// other site may show CodeDuet in a frame. (No script rules: the code runners evaluate code.)
const SECURITY = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'" },
  { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=()' },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Dev only: lets http://127.0.0.1:5250 load the app too. Its cookies are separate from
  // localhost's, so a mentor and a student can both be signed in on one machine for testing.
  allowedDevOrigins: ['127.0.0.1'],
  headers: async () => [
    { source: '/:path*', headers: SECURITY },
    // The editor, Python, the linter and the whiteboard fonts are megabytes: keep them a day.
    { source: '/:dir(monaco|pyodide|ruff|excalidraw|runtimes)/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' }] },
    { source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache' }] },
  ],
};

export default nextConfig;

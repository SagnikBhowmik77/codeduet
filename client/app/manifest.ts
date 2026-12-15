import type { MetadataRoute } from 'next';

// Step 9P: what makes CodeDuet installable ("Add to Home Screen" / "Install app"). Next serves it
// at /manifest.webmanifest and links it from every page. Icons come from app/icons/[name].
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'CodeDuet',
    short_name: 'CodeDuet',
    description: 'A mentor and a student in one room: shared code editor, video call and chat.',
    id: '/',
    start_url: '/dashboard',
    scope: '/',
    display: 'standalone',
    background_color: '#07080c',
    theme_color: '#07080c',
    categories: ['education', 'productivity'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    // Phase 5: a long press on the installed app's icon jumps straight to these.
    shortcuts: [
      { name: 'Dashboard', url: '/dashboard', icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }] },
      { name: 'Homework', url: '/homework', icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }] },
      { name: 'Search sessions', url: '/search', icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }] },
      { name: 'Notifications', url: '/notifications', icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }] },
    ],
  };
}

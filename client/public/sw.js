// CodeDuet service worker (step 9P; offline page in phase 5): makes the app installable, shows
// Web Push notifications, and shows /offline.html when a page is opened without a connection.
// It caches only that one page: CodeDuet is live (code, call, chat), so an offline copy of the
// app would only mislead.
// A push carries { title, body, link, tag, kind } from the server (server/src/push.ts).

const OFFLINE_URL = '/offline.html';
const CACHE = 'cd-offline-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.add(new Request(OFFLINE_URL, { cache: 'reload' })))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
      // Page loads go to the network at once, while the worker starts (no added wait).
      if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
      await self.clients.claim();
    })(),
  ),
);

// Only page loads: everything else goes straight to the network as before.
self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(
    (async () => {
      try {
        return (await event.preloadResponse) || (await fetch(event.request));
      } catch {
        return (await caches.match(OFFLINE_URL)) || Response.error();
      }
    })(),
  );
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'CodeDuet', body: event.data ? event.data.text() : '' };
  }
  event.waitUntil(
    (async () => {
      // Someone looking at CodeDuet right now already sees it (the bell is live).
      const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // (A test push always shows: that is the point of it.)
      if (data.tag !== 'test' && open.some((c) => c.focused && c.visibilityState === 'visible')) return;
      await self.registration.showNotification(data.title || 'CodeDuet', {
        body: data.body || '',
        tag: data.tag || undefined,
        icon: '/icons/icon-192.png',
        badge: '/icons/badge-96.png',
        data: { link: typeof data.link === 'string' && data.link.startsWith('/') ? data.link : '/notifications' },
      });
    })(),
  );
});

// A tap opens the page it is about: in a CodeDuet tab that is already open, or a new one.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.link || '/notifications', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const same = tabs.find((c) => c.url === url) || tabs.find((c) => new URL(c.url).origin === self.location.origin);
      if (same) {
        await same.focus();
        if (same.url !== url && 'navigate' in same) await same.navigate(url);
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});

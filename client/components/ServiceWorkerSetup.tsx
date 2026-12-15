'use client';

import { useEffect } from 'react';

// Step 9P: registers public/sw.js on every page (that is what makes the app installable).
// Kept apart from Pwa.tsx so the root layout stays light: that file brings the API client.
export function ServiceWorkerSetup() {
  // Phase 5: keep the browser's install offer for InstallPrompt (Pwa.tsx), which decides when to ask.
  useEffect(() => {
    const keep = (e: Event) => {
      e.preventDefault();
      (window as unknown as { __cdInstall?: Event }).__cdInstall = e;
      window.dispatchEvent(new Event('codeduet:installable'));
    };
    window.addEventListener('beforeinstallprompt', keep);
    return () => window.removeEventListener('beforeinstallprompt', keep);
  }, []);
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // An old browser or a private window: the app works the same without it.
    });
  }, []);
  return null;
}

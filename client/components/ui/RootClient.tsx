'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';

const Container = dynamic(() => import('./Toaster').then((m) => m.Toaster), { ssr: false });

// The toast container for every page, kept out of the first load. It comes with the first tap or
// key press, or shortly after the page has loaded. A toast raised before then is not lost (sonner
// hands active toasts to a container that subscribes late).
export function Toaster() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (on) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = () => setOn(true);
    const soon = () => {
      timer = setTimeout(show, 2000);
    };
    if (document.readyState === 'complete') soon();
    else window.addEventListener('load', soon, { once: true });
    window.addEventListener('pointerdown', show, { once: true });
    window.addEventListener('keydown', show, { once: true });
    return () => {
      clearTimeout(timer);
      window.removeEventListener('load', soon);
      window.removeEventListener('pointerdown', show);
      window.removeEventListener('keydown', show);
    };
  }, [on]);
  return on ? <Container /> : null;
}

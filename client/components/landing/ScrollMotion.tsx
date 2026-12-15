'use client';

import { useEffect } from 'react';

// The landing page's scroll motion, and the only place GSAP and Lenis are used: both are loaded
// by dynamic import after the page is ready, on desktop only, so no other page (and not the first
// paint) pays for them. With reduced motion nothing here runs: nothing hidden, the line drawn.
//   [data-reveal]       fades and rises into place the first time it scrolls into view
//   [data-draw]         an SVG path that draws itself as its section scrolls past
//   [data-parallax=n]   drifts n px against the scroll
// On phones, tablets and anything without a mouse, GSAP and Lenis are not loaded at all: touch
// scrolling stays native there anyway (Lenis would only add a frame loop), the drawn line and the
// drifting cards are not shown at those sizes, and the reveal is done with an observer and a CSS
// transition, which costs a phone's main thread almost nothing.
const FULL_MOTION = '(pointer: fine) and (min-width: 1024px)';

function lightReveal() {
  const pending = Array.from(document.querySelectorAll<HTMLElement>('[data-reveal]')).filter((el) => el.getBoundingClientRect().top > innerHeight * 0.92);
  for (const el of pending) {
    el.style.opacity = '0';
    el.style.transform = 'translateY(28px)';
  }
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const el = e.target as HTMLElement;
        io.unobserve(el);
        el.style.transition = 'opacity 600ms cubic-bezier(0.16, 1, 0.3, 1), transform 600ms cubic-bezier(0.16, 1, 0.3, 1)';
        el.style.opacity = '';
        el.style.transform = '';
        // Hand the element's own transitions (hover colours) back once it is in place.
        setTimeout(() => (el.style.transition = ''), 650);
      }
    },
    { rootMargin: '0px 0px -12% 0px' },
  );
  pending.forEach((el) => io.observe(el));
  return () => {
    io.disconnect();
    for (const el of pending) el.style.opacity = el.style.transform = el.style.transition = '';
  };
}

export function ScrollMotion() {
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (!matchMedia(FULL_MOTION).matches) return lightReveal();
    let cleanup = () => {};
    let cancelled = false;
    const start = async () => {
      const [{ gsap }, { ScrollTrigger }, { default: Lenis }] = await Promise.all([import('gsap'), import('gsap/ScrollTrigger'), import('lenis')]);
      if (cancelled) return;
      gsap.registerPlugin(ScrollTrigger);

      const lenis = new Lenis({ duration: 1.1, anchors: { offset: -72 } });
      lenis.on('scroll', ScrollTrigger.update);
      const tick = (time: number) => lenis.raf(time * 1000);
      gsap.ticker.add(tick);
      gsap.ticker.lagSmoothing(0);

      const ctx = gsap.context(() => {
        // Only what is still below the fold is hidden, so nothing on screen blinks.
        const below = gsap.utils.toArray<HTMLElement>('[data-reveal]').filter((el) => el.getBoundingClientRect().top > innerHeight * 0.92);
        gsap.set(below, { opacity: 0, y: 28 });
        ScrollTrigger.batch(below, {
          start: 'top 88%',
          once: true,
          onEnter: (els) => gsap.to(els, { opacity: 1, y: 0, duration: 0.7, ease: 'expo.out', stagger: 0.08, overwrite: true }),
        });

        for (const path of gsap.utils.toArray<SVGPathElement>('[data-draw]')) {
          const length = path.getTotalLength();
          gsap.fromTo(
            path,
            { strokeDasharray: length, strokeDashoffset: length },
            { strokeDashoffset: 0, ease: 'none', scrollTrigger: { trigger: path.closest('section') ?? path, start: 'top 70%', end: 'bottom 60%', scrub: 0.6 } },
          );
        }

        for (const el of gsap.utils.toArray<HTMLElement>('[data-parallax]')) {
          const n = Number(el.dataset.parallax) || 40;
          gsap.fromTo(el, { y: n / 2 }, { y: -n / 2, ease: 'none', scrollTrigger: { trigger: el, start: 'top bottom', end: 'bottom top', scrub: true } });
        }
      });

      cleanup = () => {
        ctx.revert();
        gsap.ticker.remove(tick);
        lenis.destroy();
      };
    };
    // After the page is idle: the first paint and the hero never wait for this.
    const idle = 'requestIdleCallback' in window ? requestIdleCallback(() => void start(), { timeout: 1200 }) : (setTimeout(() => void start(), 300) as unknown as number);
    return () => {
      cancelled = true;
      if ('cancelIdleCallback' in window) cancelIdleCallback(idle);
      else clearTimeout(idle);
      cleanup();
    };
  }, []);
  return null;
}

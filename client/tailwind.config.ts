import type { Config } from 'tailwindcss';
import plugin from 'tailwindcss/plugin';

// Design tokens (redesign, phase 0). Colours come from CSS variables in app/globals.css, so the
// theme (dark, light, high contrast) is switched by one attribute on <html>. The palette is
// replaced, not extended: Tailwind's default colours (slate, blue, …) do not exist here.
const v = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}', './lib/**/*.{ts,tsx}'],
  theme: {
    colors: {
      transparent: 'transparent',
      current: 'currentColor',
      inherit: 'inherit',
      black: '#000',
      white: '#fff',
      // Surfaces and text. ink-950 is the page, 900 a card, 800 a raised area, 700 a strong line,
      // 500 / 300 / 100 the three text levels.
      ink: { 950: v('ink-950'), 900: v('ink-900'), 800: v('ink-800'), 700: v('ink-700'), 500: v('ink-500'), 300: v('ink-300'), 100: v('ink-100') },
      overlay: v('overlay'),
      // 1px lines: the text colour at low opacity (border-line, border-line-strong).
      line: { DEFAULT: 'rgb(var(--line) / 0.08)', strong: 'rgb(var(--line) / 0.14)' },
      // The one accent (electric violet). It is also the mentor's identity colour.
      accent: { DEFAULT: v('mentor'), hover: v('accent-hover'), soft: 'rgb(var(--mentor) / 0.14)' },
      glow: v('glow'),
      // Who: the two people in a session (cursors, avatars, presence, names). Never decoration.
      mentor: { DEFAULT: v('mentor'), soft: 'rgb(var(--mentor) / 0.15)' },
      student: { DEFAULT: v('student'), soft: 'rgb(var(--student) / 0.15)' },
      // Status, always with an icon and a word.
      success: v('success'),
      red: { 200: v('red-200'), 300: v('red-300'), 400: v('red-400'), 500: v('red-500') },
      amber: { 100: v('amber-100'), 200: v('amber-200'), 300: v('amber-300'), 400: v('amber-400') },
      chart: v('chart'),
    },
    extend: {
      fontFamily: {
        sans: ['var(--font-geist-sans)', 'system-ui', 'sans-serif'],
        mono: ['var(--font-geist-mono)', 'ui-monospace', 'monospace'],
      },
      // Type scale: Tailwind's 12–48 steps, plus display sizes for the landing page.
      fontSize: {
        '2xs': ['0.6875rem', { lineHeight: '1rem' }],
        display: ['4rem', { lineHeight: '1.04', letterSpacing: '-0.04em' }],
        'display-lg': ['5rem', { lineHeight: '1', letterSpacing: '-0.045em' }],
      },
      letterSpacing: { heading: '-0.02em', display: '-0.035em' },
      // Radius: lg 8px (inputs, chips), xl 12px (buttons, cards), 2xl 16px (panels, modals).
      zIndex: { sticky: '10', dropdown: '20', overlay: '40', modal: '50', toast: '60', palette: '70', tooltip: '80' },
      boxShadow: {
        // Only floating layers get a real shadow; everything else is a 1px line.
        float: '0 16px 40px -12px rgb(0 0 0 / 0.55), 0 0 0 1px rgb(var(--line) / 0.08)',
        highlight: 'inset 0 1px 0 0 rgb(var(--line) / 0.06)',
        glow: '0 0 0 1px rgb(var(--mentor) / 0.35), 0 8px 32px -8px rgb(var(--glow) / 0.55)',
        'glow-sm': '0 4px 18px -6px rgb(var(--glow) / 0.6)',
      },
      transitionDuration: { fast: '150ms', base: '220ms', slow: '320ms', page: '400ms' },
      transitionTimingFunction: { out: 'cubic-bezier(0.16, 1, 0.3, 1)', 'in-out': 'cubic-bezier(0.65, 0, 0.35, 1)' },
      keyframes: {
        shimmer: { '0%': { transform: 'translateX(-100%)' }, '100%': { transform: 'translateX(100%)' } },
        'fade-up': { '0%': { opacity: '0', transform: 'translateY(6px)' }, '100%': { opacity: '1', transform: 'none' } },
        aurora: { '0%, 100%': { transform: 'translate3d(0,0,0) scale(1)' }, '50%': { transform: 'translate3d(4%,-3%,0) scale(1.08)' } },
        'pulse-ring': { '0%': { transform: 'scale(1)', opacity: '0.6' }, '100%': { transform: 'scale(1.6)', opacity: '0' } },
        shake: { '0%,100%': { transform: 'translateX(0)' }, '20%,60%': { transform: 'translateX(-6px)' }, '40%,80%': { transform: 'translateX(6px)' } },
        float: { '0%,100%': { transform: 'translateY(0)' }, '50%': { transform: 'translateY(-8px)' } },
        marquee: { '0%': { transform: 'translateX(0)' }, '100%': { transform: 'translateX(-50%)' } },
        // Opacity and transform only, so the browser can run it off the main thread (no blur).
        'hero-in': { '0%': { opacity: '0', transform: 'translateY(24px) scale(0.985)' }, '100%': { opacity: '1', transform: 'none' } },
        'frame-in': { '0%': { opacity: '0', transform: 'translateY(40px) rotateX(14deg)' }, '100%': { opacity: '1', transform: 'none' } },
        'pop-in': { '0%': { opacity: '0', transform: 'scale(0.92)' }, '100%': { opacity: '1', transform: 'none' } },
        rise: { '0%': { transform: 'translateY(14px)' }, '100%': { transform: 'none' } },
      },
      animation: {
        shimmer: 'shimmer 1.6s cubic-bezier(0.65, 0, 0.35, 1) infinite',
        'fade-up': 'fade-up 320ms cubic-bezier(0.16, 1, 0.3, 1) both',
        aurora: 'aurora 22s cubic-bezier(0.65, 0, 0.35, 1) infinite',
        'pulse-ring': 'pulse-ring 1.8s cubic-bezier(0.16, 1, 0.3, 1) infinite',
        shake: 'shake 320ms cubic-bezier(0.65, 0, 0.35, 1)',
        float: 'float 7s cubic-bezier(0.65, 0, 0.35, 1) infinite',
        marquee: 'marquee 40s linear infinite',
        // Landing entrances. Fill "backwards" so that afterwards the element's own transform
        // (pointer tilt, scroll parallax) takes over again.
        'hero-in': 'hero-in 700ms cubic-bezier(0.16, 1, 0.3, 1) backwards',
        'frame-in': 'frame-in 1100ms cubic-bezier(0.16, 1, 0.3, 1) backwards',
        'pop-in': 'pop-in 600ms cubic-bezier(0.16, 1, 0.3, 1) backwards',
        rise: 'rise 700ms cubic-bezier(0.16, 1, 0.3, 1) backwards',
      },
    },
  },
  plugins: [
    // touch: phones and tablets used with a finger, where controls need to be at least 44px.
    plugin(({ addVariant }) => addVariant('touch', '@media (pointer: coarse) and (max-width: 1023px)')),
  ],
} satisfies Config;

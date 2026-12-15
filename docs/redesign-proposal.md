# CodeDuet redesign: design system and plan (proposal, awaiting approval)

Nothing here is built yet. Approve it, or say what to change, and work starts with phase 0.

## What exists today (read from the code)

- Next 16.4.5, React 19, **Tailwind 3.4**, Geist Sans and Geist Mono (already installed).
- No component library: about 45 hand-written components, 14,000 lines, styles inline in each.
- Three themes from step 9L (dark, light, high contrast) driven by CSS variables on `<html>`.
  Every page is in English and Hindi (1,880 Hindi lines), and the axe e2e suite checks every page in
  all 3 themes × 2 languages. The redesign keeps all of that passing.
- The home page is a heading, two buttons and four text cards. The room already has mobile tabs
  (Code / Call / Chat), the whiteboard already shows the other person's pointer, and the homework
  already has visible and hidden tests.
- 29 routes in all (listed in the plan below).

## Design system

### Colour (dark is the default; light and high contrast get their own values, checked separately)

| Token | Dark | Light | Use |
|---|---|---|---|
| `bg-canvas` | `#07080C` | `#F7F7FA` | page behind everything |
| `bg-surface` | `#0C0E14` | `#FFFFFF` | cards, panels |
| `bg-raised` | `#12151D` | `#F1F2F6` | inputs, hovered rows |
| `bg-overlay` | `#1A1E28` | `#FFFFFF` | menus, modals, the ⌘K palette |
| `line` / `line-strong` | white 8% / 14% | ink 8% / 14% | 1px borders instead of shadows |
| `text-1` / `text-2` / `text-3` | `#EDEFF5` / `#A9AFBE` / `#7C8396` | `#0E1016` / `#454B5A` / `#5E6475` | all text ≥ 4.5:1 on surface |
| **`accent`** (electric violet) | `#8B7BFF` | `#5B45E0` | primary buttons, focus rings, links, glows |
| `accent-soft` / `accent-glow` | violet 14% / 35% | violet 10% / 20% | selected states, glow behind key elements |
| `mentor` / `student` | violet `#8B7BFF` / cyan `#35C8E0` | `#5B45E0` / `#0B7C93` | **identity only**: cursors, avatars, presence, name labels |
| `success` / `warning` / `danger` | `#46C98A` / `#F2B53D` / `#FF6B6B` | darker steps | status only, always with an icon and a word |

One accent (violet). The two duet colours stay because the product is about two people. They are
used only to say *who* (cursor, avatar ring, chat name), never as decoration, so the screen doesn't
turn into a rainbow. No default Tailwind palette colours anywhere: Tailwind's colour set is
replaced, not extended. Every pair is checked for contrast (and the chart colours with the
colour-blindness validator) before anything is built.

### Type

- Geist Sans for the UI, Geist Mono for code (both already loaded with `next/font`).
- Scale (px): 12 · 13 · 14 · **16 body** · 18 · 20 · 24 · 30 · 38 · 48 · 64 · 80 (landing hero only).
- Headings: weight 600, letter-spacing −0.02em (−0.035em at 48+), line-height 1.1.
  Body: line-height 1.6. Labels: 13px, weight 500. Numbers: `tabular-nums`.

### Space, shape and depth

- 8px grid (4px allowed inside dense controls). Page gutters 24 / 32 / 48px by breakpoint.
- Radius: 8px (inputs, chips), 12px (buttons, cards), 16px (panels, modals), full (avatars, pills).
- Depth: 1px low-opacity borders plus a 1px inner top highlight; real shadows only on floating
  layers (menus, modals, toasts, the floating video tile). Glass (backdrop blur) only on the top
  bar and floating panels.
- Z-index tokens: sticky 10, dropdown 20, overlay 40, modal 50, toast 60, palette 70, tooltip 80.

### Motion

- Durations: 150ms (hover, press), 220ms (menus, tabs), 320ms (panels, modals), 400ms (page
  transitions). Easing out: `cubic-bezier(0.16, 1, 0.3, 1)`; in-out `cubic-bezier(0.65, 0, 0.35, 1)`;
  a spring (stiffness 400, damping 32) for layout moves.
- Transform and opacity only. `prefers-reduced-motion` turns off parallax, marquees, aurora
  drift, cursor effects and smooth scroll, and shortens everything else to a plain fade.
- Motion library (`motion`) app-wide. GSAP + ScrollTrigger and Lenis load **only on the landing
  page**, by dynamic import, so other pages don't pay for them.

### Background (`<AppBackground />`)

Base radial gradient → slow violet aurora blobs (low opacity) → dot grid with a radial fade →
film grain (a tiny tiled SVG) → on the landing page only, a spotlight that follows the cursor. It
fills the side gutters on 1920px+ screens, with blurred orbs and faint floating code fragments
there. The session room gets a still, quieter version (no motion).

### Components (built first, shown on `/design-system`)

Button, IconButton, Input, Textarea, Select, Checkbox, Switch, Radio, OTP input, Card (with a
spotlight hover), Modal, Sheet (mobile), Dropdown, Tabs, Badge/Pill, Avatar (initials fallback,
presence dot, speaking ring), Tooltip (with shortcut hints), Toast, Skeleton, EmptyState, Stat tile
with sparkline, Progress ring, Countdown, Stepper, Command palette, Page header, and the AppShell
(top bar plus side nav). Each one has default, hover, focus, active, disabled, loading and error
states.

Packages (all free and open source): `motion`, `lucide-react`, Radix primitives through
shadcn/ui, `cmdk` (⌘K), `sonner` (toasts), `react-resizable-panels`, `gsap`, `lenis`,
`canvas-confetti`, and `@lottiefiles/dotlottie-react` (for when Lottie files exist).

## Page-by-page plan (one phase at a time; each ends with screenshots, a self-review and fixes)

| Phase | Pages | Main work |
|---|---|---|
| **0. Foundation** | `/design-system`, app shell, 404, error, loading | tokens in Tailwind and CSS variables, AppBackground, component library, top bar and side nav with active states, ⌘K, toasts, page transitions, SVG logo and wordmark, favicon and OG image, custom scrollbar and selection |
| **1. Landing** | `/` | hero (video slot with poster, animated headline, product preview that tilts, floating UI cards), tech strip, bento grid with a live mini-demo in every tile, "how it works" line that draws on scroll, live stats, FAQ, CTA, footer with privacy, terms, contact and the status light; Lighthouse 90+ checked |
| **2. Auth** | `/login`, `/signup`, `/mfa` | split layout, glowing form card with a border beam, inline validation, password strength, show/hide; then the welcome flow (role, profile) and a skippable 4-step tour |
| **3. Dashboard** | `/dashboard` | greeting with your real name, stat tiles with sparklines, activity heatmap, upcoming sessions timeline, recent snippets, topic chips, "Practice with AI" card, right rail on wide screens, designed empty states |
| **4. Session room** | `/session/[id]`, `/s/[code]` | minimal: resizable panels, a Code / Call / Chat / Board switcher with shortcuts, styled video frames with a speaking glow and initials when the camera is off, waiting state with an invite card, connection-state bar with retry, `?` shortcut list, empty chat and empty output states |
| **5. Feature pages** | homework (list, solve, create, review, class overview), whiteboard theme and templates, search, notifications and PWA prompts, security and 2FA stepper, AI practice | the brief's section on the new features (minus section 7, languages, which you asked me to leave out) |
| **6. Everything else** | mentors, mentor profile, bookings, calendar, progress, leaderboard, questions, resources, snippets, admin and safety, replay, export, profile and settings | same system, cover banner on profiles, settings in cards |
| **7. Handoff** | `DESIGN.md`, before/after screenshots, limitations | |

Every phase: screenshots at 390, 768, 1440 and 1920px, a "does this look designed or forgotten?"
pass, the 10-point self-review (fixed until every score is 9+), axe across 3 themes × 2
languages, Hindi for every new string, and the existing e2e suite kept green.

## Where the brief meets reality (decisions needed)

1. **Testimonials and stats on the landing page.** There are no real users or quotes yet, and
   invented testimonials would be fake reviews on a public site. Proposal: stats come from the
   real database (sessions held, lines written together, homework graded) through a small public
   count endpoint, and the testimonial marquee becomes a "what a session looks like" strip of real
   product moments, ready to switch to real quotes when you have them.
2. **Spline 3D in the hero.** Its runtime is heavy (about 1 MB+) and would put Lighthouse 90+ out of
   reach on phones. Proposal: no Spline. The hero uses the looping video slot (it loads after the
   page is ready, with a poster) plus CSS and canvas effects.
3. **2FA backup codes.** Supabase's two-step sign-in has no recovery codes. Today a lost phone is
   handled by an admin reset (9Q). Either I build real recovery codes (new SQL table, hashed codes,
   one endpoint), or the stepper has two steps and says "Lost your phone? An admin can reset it".
   **Proposal: build them.**
4. **"Last sign-in device".** Only the time is recorded. Proposal: show the last sign-in time only.
5. **Small backend additions the UI needs.** These are the only backend changes, each with tests:
   - Homework attempt history with a diff, and "time taken": only the latest submission is kept
     today.
   - Whiteboard in replay synced with the timeline: today the replay shows the board as it was left
     at the end.
6. **AI unavailable fallback.** AI questions have no test cases. The fallback offers a problem from
   the existing practice library (9E), which does have tests.
7. **Media and Lottie files.** I can't make them. `MEDIA.md` lists each one with a generator prompt
   and a free stock search term, and every slot ships with CSS or SVG art so nothing looks empty
   until the files arrive.
8. **Install prompt.** The custom install card works on Chrome, Edge and Android. iPhone Safari has
   no install event, so there it shows short "Share → Add to Home Screen" instructions.
9. **Tailwind stays on v3.** Smart App Control blocks Tailwind v4's native engine on this PC, so
   shadcn/ui is used in its Tailwind 3 form.

## Size

This is the largest piece of work on CodeDuet so far: about 30 screens, a component library, three
themes and two languages. It will take many turns. Each phase is finished, screenshotted and
reviewed before the next starts, so you can redirect at any point.

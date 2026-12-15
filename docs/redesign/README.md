# Redesign review

What changed on each page, how each page scored, and what is still open.
Finished on 15 December 2026. The rules behind it are in [DESIGN.md](../../DESIGN.md).

## Screenshots

- `after/<who>-<page>-<width>.webp`: every page at 390, 768, 1440 and 1920px, in the dark theme.
  `<who>` is `mentor` or `student`; public pages have no prefix.
- `before/<page>-1440.webp`: the page before its own redesign. These already have the new sidebar,
  which came first.
- `before/<page>-1920-before-fill.webp`: after the redesign, but before pages were made to fill a
  wide screen.

The people shown are two test accounts, since deleted, and the counts on the landing page came from
them. Before and after pictures may hold different data.

**No "before" picture exists** for the landing page, sign-in, dashboard, session room, homework,
practice, search, notifications and security as they first were. Their old code was replaced before
any picture was taken. For these, only the "before filling the screen" picture is available, and
for the session room none.

## What changed, page by page

| Page | What is new |
|---|---|
| Landing | full-width hero with a real recording, live feature demos, a timeline that draws itself, real counts from the database, FAQ, rich footer |
| Sign-in pages | form beside a product picture, checks as you type, password strength, show and hide, forgotten-password flow |
| Welcome | three short steps after sign-up, then a four-stop tour you can skip |
| Dashboard | greeting, stats with trend lines, activity map, sessions, and a side column with what needs attention |
| Session room | resizable panels, calmer toolbar, who is here, focus mode, shortcut list, tabs on phones |
| Whiteboard | app colours, ready-made diagrams, focus mode, moves with the replay |
| Homework | status and due dates, a review queue, tests that tick off one by one, score ring, hand-in history with a comparison |
| Practice interview | interviewer orb, hint counter, honest daily limit, a fallback with tests when the AI is down |
| Search | results grouped by session with a jump to the moment |
| Calendar, bookings | day panel, what is coming up, clearer requests |
| Mentors, mentor page | profile cards with free days, cover, reviews, booking beside them |
| Mentor's own page | live preview, "Is your page ready?" checklist, week chart |
| Progress, leaderboard | activity map, badges, skill levels, podium |
| Snippets, resources, questions | cards that fill the row, search and filters |
| Notifications, settings, security, safety | grouped cards with icons, two-step setup in three steps, backup codes |
| Admin | tabs, health charts, reasons asked for in a dialog |
| Export | controls beside a full-height document |
| 404, error, offline | drawn pages with a way back |
| Privacy, terms | new, in plain words, based on what the code really does |

## Scores

Out of 10, scored by the developer of the redesign. They are a judgement, not a measurement, so
have someone else look too. The ten points are: **V**isual impact, **C**onsistency, **U**sability,
**F**eedback and states, **R**esponsive, **A**ccessible, **P**erformance, **W**ording,
**D**elight, code **Q**uality.

| Page | V | C | U | F | R | A | P | W | D | Q |
|---|---|---|---|---|---|---|---|---|---|---|
| Landing | 9 | 9 | 9 | 9 | 9 | 9 | **8** | 9 | 10 | 9 |
| Sign-in pages, welcome | 9 | 9 | 9 | 9 | 9 | 9 | **8** | 9 | 9 | 9 |
| Dashboard | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 |
| Session room, whiteboard | 9 | 9 | 9 | 9 | **8** | 9 | 9 | 9 | 9 | 9 |
| Homework, practice | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 |
| Search, notifications | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 |
| Calendar, bookings, mentors | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 |
| Progress, leaderboard, snippets, resources, questions | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 |
| Settings, security, safety, admin | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 |
| Privacy, terms, 404 | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 | 9 |
| Design system | 9 | 10 | 9 | 9 | 9 | 9 | **7** | 9 | 9 | 9 |

Four scores are below the target of 9. The reasons are in the next section. The performance scores
of signed-in pages come from using them; Lighthouse was run only on the landing, login and design
system pages.

## What was measured

| Check | Result |
|---|---|
| Lighthouse, desktop (landing, login, design system) | performance 99, accessibility 99 to 100 |
| Lighthouse, phone: landing | performance 85 to 86, accessibility 100, best practices 96, SEO 100 |
| Lighthouse, phone: login / design system | performance 86 / 78 |
| axe, WCAG A and AA (31 pages, 3 themes, 2 languages, 390 and 1920px) | 372 scans, 0 violations; the privacy and terms pages added later also pass |
| Sideways scrolling at 390, 768, 1440 and 1920px | none on any page |
| Server tests / browser tests | 271 of 271 / 16 of 16 |

A bug was found and fixed along the way. Once the server had been running for 10 minutes, a session
that had just started could be ended as "nobody was in the room" before anyone got in.

## Known limitations

1. **Phone speed is below the goal.** The landing page scores 85 to 86 in Lighthouse's slow-phone
   test. The goal was 90, with the main content shown within 2.5 s; the test estimates 4.1 to 4.3 s.
   About half of the code it downloads is React and Next.js. Getting to 90 means building the
   landing page with far less JavaScript.
2. **Some touch targets are under the 44px goal.** The shared buttons and fields are 44px on touch
   screens. Links inside text, the icons in the top bar and the room's toolbar buttons are smaller.
3. **Tested in Edge and Chrome only.** Firefox and Safari (including iPhone) are not tested.
4. **Checked with sample data only:** the admin pages and a filled-in AI recap.
5. **Not tested:** the dialog for cancelling a booking.
6. **The privacy and terms pages are plain-language drafts.** Have them checked before real users
   sign up. There is no way to delete your own account yet.
7. **No contact link yet.** Set `NEXT_PUBLIC_CONTACT` to an email address or a link to show it.
8. **On short laptop screens** the sidebar scrolls to reach Security and Safety.
9. **Agreed changes from the brief:** no 3D hero (too heavy), no testimonials (there are no real
   ones yet), SVG drawings instead of Lottie files.

## Next improvements

1. A lighter landing page, to reach 90 on phones.
2. A "Delete my account" button in Settings.
3. Runs of the browser tests in Firefox and Safari's engine.
4. Real quotes from real students, once there are some.

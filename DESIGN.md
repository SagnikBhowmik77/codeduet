# CodeDuet design system

How the interface is built, and the rules that keep new pages looking like the old ones.
The live version, in every theme and in both languages, is at `/design-system`.

- Values live in two files: `client/app/globals.css` (colours) and `client/tailwind.config.ts`
  (type, shadows, motion, z-index).
- Components live in `client/components/ui/`.
- The original plan is in `docs/redesign-proposal.md`. Where it differs from this file, this file is right.

## Principles

1. **Dark first, calm, one accent.** Electric violet marks the main action and the focus ring.
2. **Violet is the mentor, cyan is the student.** The two colours say *who*: cursors, avatars, names.
3. **Status always has an icon and a word**, never a colour alone.
4. **Pages fill the screen.** No narrow centred column, and no bare area under a short page.
5. **Real data only.** No invented quotes, numbers or activity. An empty list says what will appear
   there and offers the next step.

## Colour

Each token is an RGB triplet on `<html data-theme="dark|light|contrast">`. With no attribute, the
device's own light, dark or "more contrast" setting decides. Tailwind's default palette is
switched off, so `bg-blue-500` does not exist.

| Class | Dark | Light | High contrast | Use |
|---|---|---|---|---|
| `ink-950` | `#07080C` | `#F4F4F8` | `#000000` | the page |
| `ink-900` | `#0D0F15` | `#FFFFFF` | `#0A0A0A` | cards and panels |
| `ink-800` | `#1B1E27` | `#ECEDF2` | `#1A1A1A` | inputs, hovered rows |
| `overlay` | `#151821` | `#FFFFFF` | `#111111` | menus, dialogs, ⌘K |
| `ink-700` | `#2A2E3A` | `#D6D9E1` | `#606060` | lines that must show |
| `ink-100` / `300` / `500` | `#EDEFF5` / `#A9AFBE` / `#8A91A5` | `#0E1016` / `#3F4553` / `#585E6E` | `#FFFFFF` / `#E6E6E6` / `#C8C8C8` | text 1 / 2 / 3 |
| `accent` (= `mentor`) | `#8B7BFF` | `#5B45E0` | `#B3A8FF` | main action, focus, the mentor |
| `student` | `#35C8E0` | `#096476` | `#5FE3F5` | the student |
| `success` | `#46C98A` | `#0F7A4A` | `#5CF2B0` | passed, saved, online |
| `amber-300` | `#FCD34D` | `#9A5600` | `#FFD75E` | due soon, reconnecting |
| `red-300` | `#FCA5A5` | `#B01E1E` | `#FF9B9B` | failed, overdue, destructive |

`border-line` and `border-line-strong` are white on dark, or near-black on light, at 8% and 14%.

`data-theme` also works on an element inside the page. The theme previews in Settings use it.

## Type

Geist for the interface and Geist Mono for code. Body is 16px with a 1.6 line height. Headings are
weight 600 with tight tracking: `tracking-heading` (−0.02em), and `tracking-display` (−0.035em) for
page titles. Numbers use `tabular-nums`. The landing hero alone uses `text-display-lg` (80px).

## Space, shape, depth

- An 8px grid, with 4px allowed inside dense controls.
- Radius: 8px inputs and chips, 12px buttons, 16px cards and dialogs, full for pills and avatars.
- Depth is a 1px line plus an inner highlight (`.card`). Only floating layers cast `shadow-float`.
- `.glass` is for the top bar and floating panels only.
- z-index: `sticky` 10, `dropdown` 20, `overlay` 40, `modal` 50, `toast` 60, `palette` 70, `tooltip` 80.

## Layout: filling the screen

The sidebar is 248px from `lg` up. Everything beside it belongs to the page: `<main>` has no maximum
width and is at least as tall as the window. The helpers are in `globals.css`.

| Helper | What it does |
|---|---|
| `.page-fill` | On `<main>`. The last block on the page, or in the open tab, takes the height that is left. |
| `.fill-col` | The same for a column beside a taller one, so both end level. |
| `.grid-fill` | As many equal columns as fit, sharing the whole row. Set the smallest column with `[--col:20rem]`. |
| `.row-fill` | Wrapping tiles where a part-filled last row also reaches the edge. |
| `data-wide-page` | On a page without the app shell that uses the full width. Hides the code fragments behind it. |

When adding a page:

1. Put cards in `.grid-fill`, not in a fixed number of columns.
2. Don't stretch a card that has nothing to show. If the list is short (about six items or fewer),
   end the page with an `EmptyState` that offers the next step, as Snippets and Bookings do.
3. Keep running text readable: page descriptions stop at `max-w-3xl`.
4. Use `col-span-full` for a form that opens inside a grid. `col-span-2` breaks `.grid-fill` when
   only one column fits.
5. Check 390, 768, 1440 and 1920px.

## Motion

| Token | Time | Use |
|---|---|---|
| `duration-fast` | 150ms | hover, press |
| `duration-base` | 220ms | menus, tabs |
| `duration-slow` | 320ms | panels, dialogs |
| `duration-page` | 400ms | page changes |

Everything eases out with `cubic-bezier(0.16, 1, 0.3, 1)`. Entrances and hovers move only transform
and opacity. Motion (Framer) is used across the app; GSAP and Lenis are for the landing page only.
With reduced motion on, animation and transition times drop to almost nothing. The session room
turns the moving background off for everyone.

## Components (`client/components/ui`)

| File | Contains |
|---|---|
| `Button.tsx` | `Button` (primary, secondary, outline, ghost, danger, link; sizes; `loading`; `asChild` for links) and `cn` |
| `Data.tsx` | `Card`, `Badge`, `DueBadge`, `Avatar`, `StatTile`, `ProgressRing`, `Skeleton`, `CountBadge`, `Kbd` |
| `Field.tsx` | `Field`, `Input`, `PasswordInput`, `OtpInput`, `Select`, `Textarea`, `Checkbox`, `Switch` |
| `Panel.tsx` | `Panel` (a card with a heading row), `ProfileCover`, `DateBlock`, `DayStrip` |
| `States.tsx` | `EmptyState`, `ErrorState`, `Illustration`, `PageHeader`, `Tabs`, `TabPanel`, `Stepper` |
| `Overlay.tsx` | dialogs, sheets, dropdowns, tooltips |
| `Ask.tsx` | `useAsk()`: confirm and ask-for-a-reason dialogs, used in place of `window.confirm` |
| `AppBackground.tsx` | the layered background, and `HeroFragments` for the landing hero |

## Accessibility

- Text is at least 4.5:1 on every surface, in all three themes.
- Focus is always visible: a violet ring, or a thicker amber one in high contrast.
- An `aria-label` on a plain `div` or `span` needs a `role`. Loading skeletons use `role="status"`.
- An icon-only button needs an `aria-label`. If a button has visible text, its label must contain
  that text, in Hindi too.
- On touch screens, controls are at least 44px tall. Use the `touch:` variant (`touch:h-11`), as
  `Button` and the fields do.
- The e2e suite runs axe (WCAG A and AA) in every theme and both languages.

## Words and languages

- Short and plain. Buttons say what they do: "Save hours", not "Submit".
- Every string goes through `useT()` and needs an entry in `client/lib/hi.ts`.
- Hindi uses formal आप and gender-neutral phrasing. Fixed terms: सेशन (session), स्टूडेंट (student),
  मेंटर (mentor), सेफ़्टी (Safety), सुरक्षा (Security), सेटिंग (Settings), दो-चरणीय साइन-इन (two-step sign-in).
- Dates, times and time zones must render the same on the server and in the first client frame.

## Screenshots

`docs/redesign/` has the before and after images. `docs/redesign/README.md` has the score for each
page and the known limitations. `MEDIA.md` lists the media files.

# Media

Every place in the interface that shows a film or a picture. Each one already works: the hero uses
a real recording of the product, and the rest is drawn in code. Nothing here is needed for launch.
The prompts are for when you want to swap in generated or stock media.

Rules for any file you add:

- Put it in `client/public/media/`. Keep names lower case, with dashes.
- Films: no sound, a clean loop, WebM plus MP4, a poster image, under 3 MB.
- Pictures: WebP or AVIF, at most twice the size they are shown at, under 200 KB.
- Dark and calm. The colours are near-black `#07080C`, violet `#8B7BFF` and cyan `#35C8E0`.
- Never show a real person's name, email or code, and check the licence of stock media.
- Generators often add garbled text. Reject any result that has letters or a logo in it.

## In use today

| File | Where | Details |
|---|---|---|
| `hero-room.webm` (298 KB), `hero-room.mp4` (142 KB) | landing hero, 900px and wider | 1440×756, 20 s. A real session: the student types Two Sum, they chat, the code runs. The MP4 is for older Safari. |
| `hero-room-960.webm` (130 KB), `hero-room-960.mp4` (86 KB) | landing hero on smaller screens | the same film at 960px |
| `hero-room-poster.jpg` (78 KB) | hero before the film loads; picture on the sign-in pages | one frame of the film |

Icons, splash screens and the link-preview image are drawn in code (`client/app/icons`,
`client/app/opengraph-image.tsx`, `client/app/icon.svg`). There are no Lottie files: the
empty-state drawings are SVG (`client/components/ui/States.tsx`).

## Slots and prompts

### 1. Landing hero

- **File:** `hero-room.webm` and `.mp4`, plus the `-960` copies and `hero-room-poster.jpg`
- **Shape and length:** 1440×756 (about 1.9:1), 15 to 25 seconds, under 400 KB if possible
- **Keep the real recording if you can.** Keeping the same names means no code has to change.
- **Prompt:** "Cinematic slow push-in on a dark monitor in a quiet room at night, abstract glowing
  lines of code with no readable text, one violet cursor and one cyan cursor moving near each other,
  shallow depth of field, soft violet rim light, near-black background, seamless loop, no people"
- **Stock search:** "code screen dark loop", "programming monitor night"

### 2. Sign-in side panel

- **File:** `auth-side.webm` and `auth-side.jpg`. Used by `components/AuthShell.tsx`
- **Shape and length:** 4:5, 1200×1500, 10 to 15 seconds, under 2 MB
- **Today:** the hero poster inside a drawn frame
- **Prompt:** "Two ribbons of light, one violet and one cyan, drifting toward each other and winding
  into one braid, near-black background, fine film grain, slow and calm, seamless loop, no text,
  empty dark space in the upper third"
- **Stock search:** "abstract light ribbon dark loop"

### 3. Empty states

- **File:** `empty-<name>.webp`, for example `empty-homework.webp`. Used by `Illustration` in `ui/States.tsx`
- **Shape:** 1:1, 480×480, transparent background
- **Today:** 13 SVG drawings that follow the theme colours. A picture would not, so you would need
  one for dark and one for light.
- **Prompt:** "Minimal 3D icon of [an open notebook / a calendar / a chat bubble / a trophy], matte
  dark glass with a thin violet edge light and a small cyan accent, front view, centred, transparent
  background, no text"
- **Stock search:** "3d icon dark glass purple"

### 4. Profile cover

- **File:** `cover-1.webp` to `cover-4.webp`. Used by `ProfileCover` in `ui/Panel.tsx`
- **Shape:** 5:1, 2400×480, under 120 KB
- **Today:** a drawn violet and cyan gradient
- **Prompt:** "Wide abstract banner, soft violet and cyan light behind frosted dark glass, very low
  contrast, subtle grain, darker at the lower left where a portrait sits, no text, no objects"
- **Stock search:** "abstract gradient banner dark purple teal"

### 5. Page not found

- **File:** `lost.webm` and `lost.jpg`. Used by `components/SystemPage.tsx`
- **Shape and length:** 1:1, 900×900, 6 to 10 seconds, under 1 MB
- **Today:** the logo as an SVG, with the cyan bracket drifting away
- **Prompt:** "A single cyan angle bracket made of glass floating slowly away from a violet one in
  dark empty space, faint dust in the light, gentle and a little playful, seamless loop, no text"
- **Stock search:** "floating glass shape dark space loop"

### 6. Link preview image

- **File:** drawn by `client/app/opengraph-image.tsx`, so it always matches the name and tagline
- **Shape:** 1200×630, under 300 KB
- **Prompt for a background only:** "Dark abstract backdrop with a violet glow at the left and a
  cyan glow at the right, faint dot grid, empty centre for a headline, no text"
- **Stock search:** "dark gradient background purple blue"

### 7. Feature section background

- **File:** `features-bg.webp`. Behind the feature grid in `components/landing/Landing.tsx`
- **Shape:** 16:9, 2560×1440, under 200 KB
- **Today:** the app background, made of a gradient, a dot grid and grain in CSS
- **Prompt:** "Very dark abstract surface, fine dot grid fading into shadow, one soft violet glow
  near the top, no sharp shapes, no text, low contrast so white text stays readable on top"
- **Stock search:** "dark grid texture background"

### 8. Final call to action

- **File:** `cta.webm` and `cta.jpg`. The last section in `components/landing/Landing.tsx`
- **Shape and length:** 21:9, 1920×822, 8 to 12 seconds, under 2 MB
- **Today:** a violet gradient
- **Prompt:** "Slow aurora of violet light with a thin cyan edge moving behind dark glass, calm,
  centre kept dark for text, seamless loop, no text, no people"
- **Stock search:** "aurora purple dark loop"

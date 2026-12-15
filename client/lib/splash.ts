// Phase 5: iPhone and iPad splash screens (Android draws its own from the manifest).
// app/icons/[name]/route.tsx draws them; app/layout.tsx links each with the screen it fits.
//   [width, height in pixels, CSS width, CSS height, pixel ratio]
export const SPLASH = [
  [1290, 2796, 430, 932, 3],
  [1179, 2556, 393, 852, 3],
  [1170, 2532, 390, 844, 3],
  [750, 1334, 375, 667, 2],
  [1668, 2388, 834, 1194, 2],
  [2048, 2732, 1024, 1366, 2],
] as const;

export const splashName = ([w, h]: readonly number[]) => `splash-${w}x${h}.png`;

export const splashLinks = () =>
  SPLASH.map((s) => ({
    url: `/icons/${splashName(s)}`,
    media: `(device-width: ${s[2]}px) and (device-height: ${s[3]}px) and (-webkit-device-pixel-ratio: ${s[4]}) and (orientation: portrait)`,
  }));

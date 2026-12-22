/**
 * Every file `pnpm assets` writes, and what it's made from. The one place that says where the icon
 * and the shared fonts are used: a new place for the icon is a new line here (README.md).
 *
 * Sources: two SVGs in icon/, from the colour tool's "Export for repo", and the framings build.ts
 * makes from mark.svg (FRAMES, frame.ts):
 * - mark: the bare cube, no tile, in a square tight around it (favicons, the desktop app, …)
 * - mono: the cube in one colour with the tick cut out (notification badges, themed icons)
 * - tile: the cube on its white tile, framed for iOS (home screens and "this is the app" places)
 * - foreground: Android's adaptive-icon foreground, 108 dp on transparent (the tile is the layer
 *   behind it, a colour: apps/android res/values*\/ic_launcher_background.xml)
 * - maskable: the foreground on white, for the web app's maskable icon
 * - wear: the cube as large as the tile's, transparent (the watch shows the whole circle, no
 *   launcher mask; its background is the target's)
 */
import { ZOOM, type Frame } from './frame.ts';

export type Source = 'mark' | 'mono' | keyof typeof FRAMES;

const WHITE = '#FFFFFF';
/** The framings of mark.svg (frame.ts). `id` is the colour tool's id prefix for each */
export const FRAMES = {
  tile: { id: 'i', zoom: ZOOM.ios, bg: WHITE },
  foreground: { id: 'a', zoom: ZOOM.android },
  maskable: { id: 'm', zoom: ZOOM.android, bg: WHITE },
  wear: { id: 'w', zoom: ZOOM.ios },
} satisfies Record<string, Frame>;

export type Target =
  /** the file as it is */
  | { kind: 'copy'; out: string; from: string }
  /** a source's SVG as build.ts has it (a framing of mark.svg) */
  | { kind: 'svg'; out: string; from: keyof typeof FRAMES }
  /** a PNG of `size` px: the source drawn `pad` px inside it, over `bg`, clipped to a circle (the
   *  one inside the padding); a transparent one made for the page colour `tune` (build.ts) */
  | {
      kind: 'png';
      out: string;
      from: Source;
      size: number;
      pad?: number;
      bg?: string;
      circle?: boolean;
      tune?: string;
    }
  /** an Android vector drawable of the mono glyph: `fit` places it like the foreground's cube
   *  (the themed icon) or centred in `glyph` dp of a `size` dp square (the notification icon) */
  | {
      kind: 'vector';
      out: string;
      size: number;
      fit: 'foreground' | { glyph: number };
      note: string;
    }
  /** the colour mark as an Android vector drawable of `size` dp, framed like the adaptive icon's
   *  foreground (vector.ts), or at `zoom` instead of the foreground's */
  | { kind: 'markVector'; out: string; size: number; zoom?: number; note: string }
  /** the README's lockup (LOCKUP): the cube and the name, drawn `scale` times LOCKUP.height high */
  | { kind: 'lockup'; out: string; theme: keyof typeof LOCKUP.themes; scale: number };

/** The README's lockup: mark.svg and the name's outlines (wordmark/ensydo.svg, Plus Jakarta Sans
 *  700), in the units of the name's own view box. The cube is `mark` high with `pad` round it and
 *  `gap` between it and the name, whose capitals sit centred on it. `height` is the PNG's height
 *  in CSS px at scale 1. Each theme's PNG is made for its page colour (`bg`): its edges are
 *  blended in linear light as if over it, so light-on-dark diagonals don't look stepped. */
export const LOCKUP = {
  mark: 130,
  pad: 4,
  gap: 24,
  height: 80,
  themes: {
    light: { text: '#1F2E5B', bg: '#FFFFFF' },
    dark: { text: '#EEEEF1', bg: '#0D1117' },
  },
} as const;

/** The site's page colour per theme (apps/site/src/styles/tokens.css --bg) */
const SITE_BG = { light: '#FCFCFD', dark: '#111114' };

const web = 'apps/web/static/';
const site = 'apps/site/public/';
const res = 'apps/android/android/app/src/main/res/';
const wear = 'apps/android/android/wear/src/main/res/';
const nativeRes = 'apps/android/native/app/src/main/res/';
const ext = 'apps/extension/icons/';

/** Android's density buckets: px per dp */
const DPI = [
  ['mdpi', 1],
  ['hdpi', 1.5],
  ['xhdpi', 2],
  ['xxhdpi', 3],
  ['xxxhdpi', 4],
] as const;

/** The app's dark background (apps/web/src/app.html theme-color): behind the watch's cube */
const DARK = '#1D1D20';

/** Android's splash icon, in dp: the box the system draws it in (an icon without its own background)
 *  and the cube inside, the web splash's 4rem at the app's 17 px root font (routes/layout.css) */
export const SPLASH = { box: 288, mark: 68 };

/** The native app's splash icon (core-splashscreen, without an icon background): the 288 dp box,
 *  and the zoom that makes the cube fill the 192 dp circle the system shows of it. At zoom 1 the
 *  outline's farthest point is 86.49 dp from the box's centre (frame.ts's framing at 288 dp), so
 *  1.11 puts it at 96.0 dp: the cube 189 × 192 dp, its top and bottom corners on the circle. */
export const NATIVE_SPLASH = { box: 288, zoom: 1.11 };

/** The watch's splash icon, in dp: the icon as scaled into the box the system draws (72 dp with an icon background colour), and
 *  the circle it shows of it (androidx core-splashscreen's values-watch: 90 and 60 dp) */
export const WEAR_SPLASH = { box: 90, circle: 60 };

export const TARGETS: Target[] = [
  // The bare cube: browser tabs, the site's nav and footer, the login screen, the start splash
  { kind: 'copy', out: web + 'favicon.svg', from: 'icon/mark.svg' },
  { kind: 'copy', out: site + 'favicon.svg', from: 'icon/mark.svg' },
  { kind: 'png', out: site + 'favicon-32.png', from: 'mark', size: 32 },
  // Settings › About shows "the app icon": the tile
  { kind: 'svg', out: web + 'icons/icon.svg', from: 'tile' },
  // The installed web app's normal icons (desktop Chrome/Edge show them as they are, so the bare
  // cube), web push notifications and the mail header (the 192 one)
  { kind: 'png', out: web + 'icons/icon-192.png', from: 'mark', size: 192 },
  { kind: 'png', out: web + 'icons/icon-512.png', from: 'mark', size: 512 },
  // Android's installed web app crops this one to its launcher shape
  { kind: 'png', out: web + 'icons/icon-maskable-512.png', from: 'maskable', size: 512 },
  // iOS home screens (web app and site)
  { kind: 'png', out: web + 'icons/apple-touch-icon.png', from: 'tile', size: 180 },
  { kind: 'png', out: site + 'apple-touch-icon.png', from: 'tile', size: 180 },
  // The iOS app's icon: the tile, which iOS cuts to its shape (no transparency allowed)
  {
    kind: 'png',
    out: 'apps/ios/Ensydo/Assets.xcassets/AppIcon.appiconset/icon.png',
    from: 'tile',
    size: 1024,
  },
  // Its welcome screen: 108 pt at 3x
  {
    kind: 'png',
    out: 'apps/ios/Ensydo/Assets.xcassets/Mark.imageset/mark.png',
    from: 'mark',
    size: 324,
  },
  // The desktop app's window and tray icon (apps/desktop/src/main.ts)
  { kind: 'png', out: web + 'icons/mark-64.png', from: 'mark', size: 64 },
  // The badge next to web push notifications on Android: one colour, the system tints it
  { kind: 'png', out: web + 'icons/badge-96.png', from: 'mono', size: 96 },
  // the server's mail icon (crates/ensydo-server/src/mail.rs)
  { kind: 'png', out: 'crates/ensydo-server/assets/mail-icon.png', from: 'mark', size: 192 },
  // The desktop app's .exe, installer and Flatpak: desktops show icons as shapes
  { kind: 'png', out: 'apps/desktop/icons/icon-512.png', from: 'mark', size: 512 },
  // The browser extension: the toolbar ones fill their square; the 128 px one is the store icon
  // too, 96 px of artwork in 16 px of padding as the Chrome Web Store asks
  { kind: 'png', out: ext + 'icon-16.png', from: 'mark', size: 16 },
  { kind: 'png', out: ext + 'icon-32.png', from: 'mark', size: 32 },
  { kind: 'png', out: ext + 'icon-48.png', from: 'mark', size: 48, pad: 1 },
  { kind: 'png', out: ext + 'icon-128.png', from: 'mark', size: 128, pad: 16 },
  // The Android app: the adaptive icon's foreground (108 dp, a vector, sharp at every density) and
  // the legacy launcher icons (48 dp) for Android 7 (minSdk 24), which has no adaptive icons
  {
    kind: 'markVector',
    out: res + 'drawable/ic_launcher_foreground_ensydo.xml',
    size: 108,
    note: "The adaptive icon's foreground: the cube in the 72 dp the launcher shows.",
  },
  ...DPI.flatMap(([dpi, k]): Target[] => [
    { kind: 'png', out: `${res}mipmap-${dpi}/ic_launcher.png`, from: 'tile', size: 48 * k },
    {
      kind: 'png',
      out: `${res}mipmap-${dpi}/ic_launcher_round.png`,
      from: 'tile',
      size: 48 * k,
      circle: true,
    },
  ]),
  // The native Android app (apps/android/native): the same adaptive icon as the Capacitor app. Its
  // minSdk is 26, so the launcher always takes mipmap-anydpi-v26: no legacy PNGs
  {
    kind: 'markVector',
    out: nativeRes + 'drawable/ic_launcher_foreground_ensydo.xml',
    size: 108,
    note: "The adaptive icon's foreground: the cube in the 72 dp the launcher shows.",
  },
  {
    kind: 'vector',
    out: nativeRes + 'drawable/ic_launcher_monochrome_ensydo.xml',
    size: 108,
    fit: 'foreground',
    note: "Themed icon: the cube in one colour, the tick cut out; placed like the foreground's cube.",
  },
  // The native app's start splash (res/values/themes.xml, core-splashscreen on every API level):
  // the cube as large as the circle the system shows, sharp at any density
  {
    kind: 'markVector',
    out: nativeRes + 'drawable/splash_ensydo.xml',
    size: NATIVE_SPLASH.box,
    zoom: NATIVE_SPLASH.zoom,
    note: 'The start splash: the cube filling the 192 dp circle the system shows of the 288 dp icon.',
  },
  {
    kind: 'vector',
    out: nativeRes + 'drawable/ic_stat_ensydo.xml',
    size: 24,
    fit: { glyph: 22 },
    note: "Notification icon: the themed icon's glyph, white on transparent.",
  },
  // Android's start splash (res/values/styles.xml): the cube as large as the web app's own start
  // splash shows it (4rem, routes/layout.css #boot-shell), in the 288 dp the system draws a splash
  // icon at, so the hand-over to the web page is one picture, not a big cube then a small one,
  // and sharp (the launcher foreground stretched to 288 dp was blurry; Hb6HzjIT).
  ...DPI.map(([dpi, k]): Target => ({
    kind: 'png',
    out: `${res}drawable-${dpi}/splash_ensydo.png`,
    from: 'mark',
    size: SPLASH.box * k,
    pad: ((SPLASH.box - SPLASH.mark) / 2) * k,
  })),
  {
    kind: 'vector',
    out: res + 'drawable/ic_launcher_monochrome_ensydo.xml',
    size: 108,
    fit: 'foreground',
    note: "Themed icon: the cube in one colour, the tick cut out; placed like the foreground's cube.",
  },
  {
    kind: 'vector',
    out: res + 'drawable/ic_stat_ensydo.xml',
    size: 24,
    fit: { glyph: 22 },
    note: "Notification icon: the themed icon's glyph, white on transparent.",
  },
  // Wear OS: round launcher icons on the app's dark background (watches are black), and the mark
  // the watch app shows
  ...DPI.flatMap(([dpi, k]): Target[] => [
    {
      kind: 'png',
      out: `${wear}mipmap-${dpi}/ic_launcher.png`,
      from: 'wear',
      size: 48 * k,
      bg: DARK,
      circle: true,
    },
    {
      kind: 'png',
      out: `${wear}mipmap-${dpi}/ic_launcher_round.png`,
      from: 'wear',
      size: 48 * k,
      bg: DARK,
      circle: true,
    },
  ]),
  // The watch's start splash (wear res/values-v31/styles.xml): the launcher icon as it is, the
  // cube on its dark circle, filling the circle the system shows; without it Wear OS put the
  // launcher PNG on a white circle of its own (9oRlyGSY)
  ...DPI.map(([dpi, k]): Target => ({
    kind: 'png',
    out: `${wear}drawable-${dpi}/splash_ensydo.png`,
    from: 'wear',
    size: WEAR_SPLASH.box * k,
    pad: ((WEAR_SPLASH.box - WEAR_SPLASH.circle) / 2) * k,
    bg: DARK,
    circle: true,
  })),
  { kind: 'png', out: wear + 'drawable-nodpi/ensydo_mark.png', from: 'mark', size: 96 },
  // Google Play's store icon: 512 px, full-bleed square (Play rounds the corners itself), the white
  // tile with the cube like the launcher icons (apps/android/store/pictures.md)
  { kind: 'png', out: 'apps/android/store/icon-512.png', from: 'tile', size: 512 },
  // Inter, the text font of the app and the site (self-hosted, no font CDN): the site Google's cut
  // as Fontsource has it, the app the same cut with open digits (README.md)
  ...['inter-open-digits-latin.woff2', 'inter-open-digits-latin-ext.woff2'].map((f): Target => ({
    kind: 'copy',
    out: web + 'fonts/' + f,
    from: 'fonts/' + f,
  })),
  { kind: 'copy', out: web + 'fonts/Inter-LICENSE.txt', from: 'fonts/Inter-LICENSE.txt' },
  ...[
    'inter-latin-wght-normal.woff2',
    'inter-latin-ext-wght-normal.woff2',
    'Inter-LICENSE.txt',
  ].map((f): Target => ({ kind: 'copy', out: site + 'fonts/' + f, from: 'fonts/' + f })),
  // The site's logo in the nav (30 px) and the footer (20 px), a PNG per theme for its page colour
  // (apps/site tokens.css --bg), at 1x and 2x: a 3x screen scales the 2x down, and at that density
  // the edges' steps are too fine to see (layouts/Base.astro)
  ...[30, 20].flatMap((px) =>
    (['light', 'dark'] as const).flatMap((theme) =>
      [1, 2].map((scale): Target => ({
        kind: 'png',
        out: `${site}brand/mark-${px}.${theme}${scale > 1 ? `@${scale}x` : ''}.png`,
        from: 'mark',
        size: px * scale,
        tune: SITE_BG[theme],
      })),
    ),
  ),
  // The README's lockup (README.md <picture>): a PNG per GitHub theme, at 1x and 2x
  ...(['light', 'dark'] as const).flatMap((theme) =>
    [1, 2].map((scale): Target => ({
      kind: 'lockup',
      out: `docs/readme/wordmark.${theme}${scale > 1 ? `@${scale}x` : ''}.png`,
      theme,
      scale,
    })),
  ),
];

/** The files under assets/ the targets are made from */
export const SOURCES = [
  'icon/mark.svg',
  'icon/mono.svg',
  'icon/settings.json',
  'wordmark/ensydo.svg',
  'fonts/inter-latin-wght-normal.woff2',
  'fonts/inter-latin-ext-wght-normal.woff2',
  'fonts/Inter-LICENSE.txt',
  'fonts/inter-open-digits-latin.woff2',
  'fonts/inter-open-digits-latin-ext.woff2',
];

import { isHexColor } from './background';

/**
 * The main window's title bar (pFNrQfIP, option A): the system's bar is hidden and only its window
 * buttons stay (minimize, maximize, close), drawn over the page's top right in a band of this
 * height (Electron's titleBarOverlay, the web's Window Controls Overlay). The page leaves the band
 * free and makes it the window's handle (apps/web lib/native/desktop-titlebar.css, which the
 * preload injects), in the colour of what it shows there (the desk), which the preload reports
 * (`pageColour`) and the buttons take on.
 *
 * Windows draws them as its own: Snap layouts on maximize (Windows 11), the system menu, double-
 * click to maximize on the band. Linux (X11 and Wayland, the Flatpak too): Chromium's buttons, the
 * same way. macOS (later) would keep its traffic lights with 'hiddenInset' instead.
 */
export const TITLEBAR_HEIGHT = 40;

/** The desk's colours at the default backgrounds (apps/web redesign.css --rd-desk), before the
 *  page reports its own */
export const DESK_COLORS = { light: '#f2f2f1', dark: '#1b1b1e' };

/**
 * Whether the window gets the overlay: Windows and Linux (not macOS: not built yet). Not without a
 * display (`--ozone-platform=headless`, the tests in CI): Electron 45 crashes drawing its buttons
 * there.
 */
export const hasOverlay = (platform: NodeJS.Platform, ozonePlatform = '') =>
  (platform === 'win32' || platform === 'linux') && ozonePlatform !== 'headless';

/** The buttons in `color`'s band: black or white symbols, whichever reads on it */
export function overlayColors(color: string): {
  color: string;
  symbolColor: string;
  height: number;
} {
  const hex = color.length === 4 ? color.replace(/\w/g, (c) => c + c) : color;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  // Relative luminance (WCAG): the symbols' colour with the higher contrast on it.
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const l = 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
  const dark = (l + 0.05) / 0.05 > 1.05 / (l + 0.05);
  return { color, symbolColor: dark ? '#000000' : '#ffffff', height: TITLEBAR_HEIGHT };
}

/** The main window's options for its title bar: the band's colour from the last start, else the
 *  desk's at the system's theme */
export function titleBarOptions(
  overlay: boolean,
  saved: unknown,
  systemDark: boolean,
): { titleBarStyle?: 'hidden'; titleBarOverlay?: ReturnType<typeof overlayColors> } {
  if (!overlay) return {};
  const color = isHexColor(saved) ? saved : systemDark ? DESK_COLORS.dark : DESK_COLORS.light;
  return { titleBarStyle: 'hidden', titleBarOverlay: overlayColors(color) };
}

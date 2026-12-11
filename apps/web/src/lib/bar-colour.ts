import { slowed } from './animation-speed';
import { syncThemeColor } from './theme';

/**
 * The browser's bar colour (`theme-color`) as dim as the page under the sheets' shades: the page's colour with a sheet's shade over it. Each sheet says how strong its shade
 * is (`shadeBars`), the strongest shows, over the time its backdrop takes to get there; with none
 * left, the colour the app keeps there (theme.ts) comes back.
 */
const shades = new Map<symbol, { shade: number; scrim: string }>();
let shown = 0;
let tween = 0;
let paint: CanvasRenderingContext2D | null = null;

export function shadeBars(sheet: symbol, shade: number, scrim: string, ms = 0) {
  if (shade > 0.001) shades.set(sheet, { shade, scrim });
  else shades.delete(sheet);
  const top = [...shades.values()].reduce((a, b) => (b.shade > a.shade ? b : a), {
    shade: 0,
    scrim,
  });
  cancelAnimationFrame(tween);
  const from = shown;
  const start = performance.now();
  const step = (now: number) => {
    const t = ms ? Math.min(1, Math.max(0, now - start) / slowed(ms)) : 1;
    // (The backdrop's own curve is close to this ease-out; a bar's colour needs no more.)
    draw(from + (top.shade - from) * (1 - (1 - t) ** 3), top.scrim);
    if (t < 1) tween = requestAnimationFrame(step);
  };
  // A tween's first step is where it is already: in the next frame, not here (it reads the page's
  // colour, which restyled a sheet just built and placed in the tap that opened it, gKHkGl2Q).
  if (ms) tween = requestAnimationFrame(step);
  else step(start);
}

function draw(shade: number, scrim: string) {
  shown = shade;
  if (shade <= 0.001) return syncThemeColor();
  paint ??= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext(
    '2d',
    { willReadFrequently: true },
  );
  if (!paint) return;
  paint.globalAlpha = 1;
  paint.fillStyle =
    getComputedStyle(document.documentElement).getPropertyValue('--background').trim() || '#fff';
  paint.fillRect(0, 0, 1, 1);
  paint.globalAlpha = shade;
  paint.fillStyle = scrim;
  paint.fillRect(0, 0, 1, 1);
  const [r, g, b] = paint.getImageData(0, 0, 1, 1).data;
  for (const meta of document.querySelectorAll('meta[name=theme-color]'))
    meta.setAttribute('content', `rgb(${r} ${g} ${b})`);
}

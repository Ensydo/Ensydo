/**
 * The README's lockup as one SVG: mark.svg and the name's outlines (wordmark/ensydo.svg) side by
 * side, laid out as LOCKUP says, at the pixel size of a `scale` PNG. build.ts draws it.
 */
import { LOCKUP } from './targets.ts';

export type Theme = keyof typeof LOCKUP.themes;

/** The PNG's size in px and the SVG to draw into it */
export function lockup(mark: string, name: string, theme: Theme, scale: number) {
  const box = /viewBox="([^"]+)"/.exec(name)?.[1]?.split(/[ ,]+/).map(Number);
  if (box?.length !== 4) throw new Error('wordmark/ensydo.svg needs a view box');
  const [, ny, nw, nh] = box as [number, number, number, number];
  const { mark: m, pad, gap, height } = LOCKUP;
  const h = m + 2 * pad,
    k = (height * scale) / h,
    width = Math.round((2 * pad + m + gap + nw) * k),
    px = height * scale;
  // the name's capitals are centred on the cube in its view box's own frame: it keeps its y
  const inner = (svg: string) => svg.replace(/^[\s\S]*?<svg[^>]*>|<\/svg>\s*$/g, '');
  const markBox = /viewBox="([^"]+)"/.exec(mark)?.[1];
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${px}" viewBox="0 0 ${width / k} ${h}">` +
    `<svg x="${pad}" y="${pad}" width="${m}" height="${m}" viewBox="${markBox}">${inner(mark)}</svg>` +
    `<svg x="${pad + m + gap}" y="${ny}" width="${nw}" height="${nh}" viewBox="${box.join(' ')}" overflow="visible" fill="${LOCKUP.themes[theme].text}">${inner(name)}</svg>` +
    `</svg>`;
  return { svg, width, height: px };
}

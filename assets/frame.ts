/**
 * The icon's framings, made from mark.svg the way the colour tool frames it on export: the cube in a
 * 1024 square, `zoom`ed about the centre, on a `bg` rect or transparent. The zooms are the tool's
 * (icon/settings.json), so the tool stays the one place they're set.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/** The colour tool's per-platform zooms (icon/settings.json): `ios` frames the tile (iOS home
 *  screens, the legacy launcher icons, the store icon), `android` the adaptive-icon foreground */
const settings = JSON.parse(readFileSync(join(here, 'icon', 'settings.json'), 'utf8')) as Record<
  'iosZ' | 'andZ' | 'iosX' | 'iosY' | 'andX' | 'andY',
  number
>;
// The tool can also shift the cube per platform; frame() only centres it
for (const k of ['iosX', 'iosY', 'andX', 'andY'] as const)
  if (settings[k] !== 0)
    throw new Error(
      `icon/settings.json ${k} is ${settings[k]}: frame.ts doesn't apply offsets yet`,
    );
export const ZOOM = { ios: settings.iosZ, android: settings.andZ };

export type Frame = {
  /** the letter the tool puts in front of the SVG's ids (`eh0` → `ih0`), so several framings can
   *  sit inline in one page */
  id: string;
  zoom: number;
  bg?: string;
};

/** The tool's frame: its 36-unit stage drawn at 1024 px, the cube at `FIT` of the stage at zoom 1
 *  (≈ 61% of the side), centred on mark.svg's view box */
export const STAGE = 36;
export const FIT = 0.759;

/** mark.svg in a 1024 square, byte for byte as the tool exports its tile, foreground and maskable
 *  SVGs (throws if mark.svg isn’t that tool’s markup) */
export function frame(mark: string, f: Frame): string {
  const vb = /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="([^"]+)">/.exec(mark);
  if (!vb || !mark.endsWith('</svg>\n') || !mark.includes('</defs>'))
    throw new Error('mark.svg: not the colour tool’s export');
  const [x, y, w, h] = vb[1]!.split(' ').map(Number) as [number, number, number, number];
  const n = (v: number) => +v.toFixed(3);
  const head =
    (f.bg ? `<rect width="1024" height="1024" fill="${f.bg}"/>` : '') +
    `<g transform="translate(512 512) scale(${f.zoom}) translate(-512 -512)">` +
    `<g transform="scale(${n(1024 / STAGE)}) translate(${STAGE / 2} ${STAGE / 2}) scale(${FIT}) translate(${n(-(x + w / 2))} ${n(-(y + h / 2))})">`;
  return (
    mark
      .slice(0, -'</svg>\n'.length)
      .replace(vb[0], '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">')
      .replace(/(id="|url\(#)eh/g, `$1${f.id}h`)
      .replace('</defs>', '</defs>' + head) + '</g></g></svg>\n'
  );
}

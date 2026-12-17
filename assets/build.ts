/**
 * `pnpm assets`: writes every file in targets.ts from the sources in icon/ and fonts/, and records
 * what it wrote in generated.json (assets.test.ts checks nothing changed by hand or was left out).
 * The PNGs are drawn by Chromium (Playwright's), several times larger, and brought down to their
 * size in linear light (raster, below).
 */
import { chromium } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { frame, ZOOM } from './frame.ts';
import { lockup } from './lockup.ts';
import { markVector } from './vector.ts';
import { FRAMES, LOCKUP, SOURCES, TARGETS, type Source, type Target } from './targets.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..');
const file = (s: 'mark' | 'mono') => readFileSync(join(here, 'icon', s + '.svg'), 'utf8');
const name = () => readFileSync(join(here, 'wordmark/ensydo.svg'), 'utf8');
const svgOf = (s: Source) =>
  s === 'mark' || s === 'mono' ? file(s) : frame(file('mark'), FRAMES[s]);
const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const write = (out: string, data: Buffer | string) => {
  mkdirSync(dirname(join(repo, out)), { recursive: true });
  writeFileSync(join(repo, out), data);
};

const browser = await chromium.launch();
const page = await browser.newPage();

/** How a PNG is drawn: `pad` px of room round the source, over `bg`, clipped to the circle inside
 *  the padding, and, when transparent, made for the page colour `tune` (below) */
type Draw = { pad?: number; bg?: string; circle?: boolean; tune?: string };

// Every PNG is drawn several times larger and brought down in linear light, not in sRGB as a
// browser's own scaling does: in sRGB a light edge on a dark colour comes out too dark, which makes
// diagonals look stepped and thins the tick. Opaque pixels (and PNGs with a `bg`) are then exact. A
// transparent PNG's edge pixels are blended by whoever shows it, again in sRGB: with `tune`, each
// one's alpha is chosen so that that sRGB blend over `tune` gives what the linear one would.
const raster = async (svg: string, w: number, h: number, d: Draw): Promise<Buffer> => {
  const b64 = await page.evaluate(
    async ([svg, w, h, d]) => {
      const img = await new Promise<HTMLImageElement>((ok, fail) => {
        const i = new Image();
        i.onload = () => ok(i);
        i.onerror = fail;
        i.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      });
      const k = Math.max(2, Math.min(8, Math.floor(4096 / Math.max(w, h)))),
        W = w * k,
        H = h * k,
        pad = (d.pad ?? 0) * k;
      const big = new OffscreenCanvas(W, H),
        g = big.getContext('2d', { willReadFrequently: true })!;
      if (d.circle) {
        g.beginPath();
        g.arc(W / 2, H / 2, Math.min(W, H) / 2 - pad, 0, 2 * Math.PI);
        g.clip();
      }
      if (d.bg) {
        g.fillStyle = d.bg;
        g.fillRect(0, 0, W, H);
      }
      g.drawImage(img, pad, pad, W - 2 * pad, H - 2 * pad);
      const src = g.getImageData(0, 0, W, H).data;
      const lin = new Float64Array(256).map((_, i) => {
        const c = i / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      const enc = (x: number) =>
        255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.min(1, x) ** (1 / 2.4) - 0.055);
      const ground = d.tune ? [1, 3, 5].map((i) => parseInt(d.tune!.slice(i, i + 2), 16)) : null;
      const out = new ImageData(w, h),
        o = out.data;
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          let a = 0;
          const c = [0, 0, 0];
          for (let v = 0; v < k; v++)
            for (let u = 0; u < k; u++) {
              const i = ((y * k + v) * W + x * k + u) * 4,
                al = src[i + 3]! / 255;
              if (!al) continue;
              a += al;
              for (let n = 0; n < 3; n++) c[n]! += lin[src[i + n]!]! * al;
            }
          if (a === 0) continue;
          const L = c.map((v) => v / a),
            C = L.map(enc);
          let al = a / (k * k);
          if (ground && al < 1) {
            // the colour the linear blend gives over the page, and the alpha that gets there in sRGB
            let num = 0,
              den = 0;
            for (let n = 0; n < 3; n++) {
              const want = enc(lin[ground[n]!]! * (1 - al) + L[n]! * al);
              num += (want - ground[n]!) * (C[n]! - ground[n]!);
              den += (C[n]! - ground[n]!) ** 2;
            }
            if (den > 1) al = Math.min(1, Math.max(0, num / den));
          }
          o.set([...C.map(Math.round), Math.round(al * 255)], (y * w + x) * 4);
        }
      const c = new OffscreenCanvas(w, h);
      c.getContext('2d')!.putImageData(out, 0, 0);
      const a = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
      let s = '';
      for (let i = 0; i < a.length; i += 0x8000)
        s += String.fromCharCode(...a.subarray(i, i + 0x8000));
      return btoa(s);
    },
    [svg, w, h, d] as const,
  );
  return Buffer.from(b64, 'base64');
};

type Png = Extract<Target, { kind: 'png' }>;
const png = (t: Png) => raster(svgOf(t.from), t.size, t.size, t);

// The README's lockup, made for its theme's page colour
type Lockup = Extract<Target, { kind: 'lockup' }>;
const lockupPng = (t: Lockup) => {
  const l = lockup(file('mark'), name(), t.theme, t.scale);
  return raster(l.svg, l.width, l.height, { tune: LOCKUP.themes[t.theme].bg });
};

// The glyph's path and box (mark units), and where the foreground's cube sits (of 1024 = 108 dp)
const geo = await page.evaluate(
  async ([mono, fg]) => {
    const doc = new DOMParser().parseFromString(mono, 'image/svg+xml');
    const d = doc.querySelector('path')!.getAttribute('d')!;
    const ns = 'http://www.w3.org/2000/svg',
      t = document.createElementNS(ns, 'svg');
    t.innerHTML = `<path d="${d}"/>`;
    document.body.append(t);
    const b = (t.firstChild as SVGPathElement).getBBox();
    t.remove();
    const img = await new Promise<HTMLImageElement>((ok) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(fg);
    });
    const c = new OffscreenCanvas(1024, 1024),
      g = c.getContext('2d')!;
    g.drawImage(img, 0, 0, 1024, 1024);
    const px = g.getImageData(0, 0, 1024, 1024).data;
    let x0 = 1e9,
      y0 = 1e9,
      x1 = -1,
      y1 = -1;
    for (let y = 0; y < 1024; y++)
      for (let x = 0; x < 1024; x++)
        if (px[(y * 1024 + x) * 4 + 3]! > 8) {
          x0 = Math.min(x0, x);
          x1 = Math.max(x1, x);
          y0 = Math.min(y0, y);
          y1 = Math.max(y1, y);
        }
    return {
      d,
      box: { x: b.x, y: b.y, w: b.width, h: b.height },
      fg: [x0, y0, x1 + 1, y1 + 1] as const,
    };
  },
  [svgOf('mono'), svgOf('foreground')] as const,
);

type Vector = Extract<Target, { kind: 'vector' }>;
const vector = (t: Vector) => {
  const { box } = geo,
    n = (v: number, p: number) => +v.toFixed(p);
  let scale: number, tx: number, ty: number;
  if (t.fit === 'foreground') {
    const k = t.size / 1024,
      [x0, y0, x1] = geo.fg;
    scale = ((x1 - x0) * k) / box.w;
    tx = x0 * k - box.x * scale;
    ty = y0 * k - box.y * scale;
  } else {
    scale = t.fit.glyph / Math.max(box.w, box.h);
    tx = t.size / 2 - (box.x + box.w / 2) * scale;
    ty = t.size / 2 - (box.y + box.h / 2) * scale;
  }
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- ${t.note} Written by assets/build.ts (pnpm assets). -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="${t.size}dp"
    android:height="${t.size}dp"
    android:viewportWidth="${t.size}"
    android:viewportHeight="${t.size}">
    <group android:scaleX="${n(scale, 5)}" android:scaleY="${n(scale, 5)}" android:translateX="${n(tx, 4)}" android:translateY="${n(ty, 4)}">
        <path android:fillColor="#FFFFFF" android:fillType="evenOdd" android:pathData="${geo.d}" />
    </group>
</vector>
`;
};

const mail = (from: string) => {
  const b64 = readFileSync(join(repo, from)).toString('base64');
  const lines = b64.match(/.{1,100}/g)!.map((l) => `  '${l}'`);
  return `/**
 * The bare cube (${from}) for the HTML part of emails, sent inline as a CID attachment: it shows
 * without "load remote images", works on instances the recipient can't reach, and tells no server
 * that the email was opened. Written by assets/build.ts (pnpm assets).
 */
export const MAIL_ICON_PNG =
${lines.join(' +\n')};
`;
};

const outputs: Record<string, string> = {};
try {
  // the mail icon is made from a PNG another target writes: everything else first
  for (const t of [...TARGETS].sort((a, b) => +(a.kind === 'mail') - +(b.kind === 'mail'))) {
    const data =
      t.kind === 'copy'
        ? readFileSync(join(here, t.from))
        : t.kind === 'svg'
          ? svgOf(t.from)
          : t.kind === 'png'
            ? await png(t)
            : t.kind === 'vector'
              ? vector(t)
              : t.kind === 'markVector'
                ? markVector(file('mark'), t.size, ZOOM.android, t.note)
                : t.kind === 'lockup'
                  ? await lockupPng(t)
                  : mail(t.from);
    write(t.out, data);
    outputs[t.out] = sha(data);
  }
} finally {
  await browser.close();
}
const sources = Object.fromEntries(SOURCES.map((s) => [s, sha(readFileSync(join(here, s)))]));
writeFileSync(join(here, 'generated.json'), JSON.stringify({ sources, outputs }, null, 2) + '\n');
console.log(`wrote ${Object.keys(outputs).length} files (assets/generated.json)`);

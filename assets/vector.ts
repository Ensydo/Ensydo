/**
 * The colour mark as an Android vector drawable: mark.svg's outline, gradient, face shading and
 * tick, framed like the adaptive icon's foreground (frame.ts), so the launcher draws it sharp at any
 * density instead of picking one of five PNGs.
 *
 * Android can draw a `<clip-path>` without anti-aliasing, so nothing here is clipped: each face is
 * cut to the outline geometrically (the outline's round corners as short lines, far finer than a
 * pixel), and the tick lies inside the outline anyway.
 */
import { FIT, STAGE } from './frame.ts';

type Pt = [number, number];
type Cmd =
  { c: 'M' | 'L' | 'Z'; p?: Pt } | { c: 'A'; r: number; large: number; sweep: number; p: Pt };

/** A path of absolute M, L, circular A and Z (what mark.svg is made of) */
function parse(d: string): Cmd[] {
  const out: Cmd[] = [];
  for (const m of d.matchAll(/([MLAZ])([^MLAZ]*)/g)) {
    const n = m[2]!.trim().split(/[ ,]+/).filter(Boolean).map(Number);
    if (m[1] === 'Z') out.push({ c: 'Z' });
    else if (m[1] === 'A') {
      if (n[0] !== n[1] || n[2] !== 0) throw new Error('mark.svg: only circular arcs');
      out.push({ c: 'A', r: n[0]!, large: n[3]!, sweep: n[4]!, p: [n[5]!, n[6]!] });
    } else out.push({ c: m[1] as 'M' | 'L', p: [n[0]!, n[1]!] });
  }
  return out;
}

/** The arc from a to b as points (b included), `step` radians apart at most */
function arcPoints(a: Pt, b: Pt, r: number, large: number, sweep: number, step = Math.PI / 64) {
  const mx = (a[0] - b[0]) / 2,
    my = (a[1] - b[1]) / 2,
    d2 = mx * mx + my * my,
    rr = Math.max(r, Math.sqrt(d2)),
    k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rr * rr - d2) / d2));
  const cx = (a[0] + b[0]) / 2 + k * my,
    cy = (a[1] + b[1]) / 2 - k * mx;
  const t0 = Math.atan2(a[1] - cy, a[0] - cx);
  let dt = Math.atan2(b[1] - cy, b[0] - cx) - t0;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(dt) / step));
  return Array.from({ length: n }, (_, i): Pt => {
    const t = t0 + (dt * (i + 1)) / n;
    return [cx + rr * Math.cos(t), cy + rr * Math.sin(t)];
  });
}

/** A closed path as a polygon (arcs as short lines) */
function polygon(d: string): Pt[] {
  const pts: Pt[] = [];
  for (const c of parse(d)) {
    if (c.c === 'M' || c.c === 'L') pts.push(c.p!);
    else if (c.c === 'A') pts.push(...arcPoints(pts.at(-1)!, c.p, c.r, c.large, c.sweep));
  }
  return pts;
}

const area = (P: Pt[]) =>
  P.reduce((s, p, i) => {
    const q = P[(i + 1) % P.length]!;
    return s + p[0] * q[1] - q[0] * p[1];
  }, 0) / 2;

/** `subject` cut to the convex polygon `clip` (Sutherland–Hodgman) */
function cut(subject: Pt[], clip: Pt[]): Pt[] {
  const o = Math.sign(area(clip));
  let out = subject;
  for (let i = 0; i < clip.length && out.length; i++) {
    const a = clip[i]!,
      b = clip[(i + 1) % clip.length]!;
    const side = (p: Pt) => o * ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));
    const cross = (p: Pt, q: Pt): Pt => {
      const t = side(p) / (side(p) - side(q));
      return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    };
    const next: Pt[] = [];
    out.forEach((p, j) => {
      const q = out[(j + 1) % out.length]!;
      if (side(p) >= 0) {
        next.push(p);
        if (side(q) < 0) next.push(cross(p, q));
      } else if (side(q) >= 0) next.push(cross(p, q));
    });
    out = next;
  }
  return out;
}

const attr = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];
/** #rgb or #rrggbb as Android's #AARRGGBB, opaque */
const argb = (hex: string) => {
  const h = hex.slice(1);
  return '#FF' + (h.length === 3 ? [...h].map((x) => x + x).join('') : h).toUpperCase();
};

/** mark.svg as a `size` dp vector drawable, framed as frame.ts frames the foreground at `zoom` */
export function markVector(mark: string, size: number, zoom: number, note: string): string {
  const vb = /viewBox="([^"]+)"/.exec(mark)![1]!.split(' ').map(Number) as [
    number,
    number,
    number,
    number,
  ];
  // frame.ts's transform, mark units to its 1024 square, then to `size`
  const n3 = (v: number) => +v.toFixed(3),
    K = n3(1024 / STAGE),
    c = [-n3(-(vb[0] + vb[2] / 2)), -n3(-(vb[1] + vb[3] / 2))] as const,
    s = (size / 1024) * zoom * K * FIT;
  const tr = (p: Pt): Pt =>
    [0, 1].map(
      (i) => (size / 1024) * (512 - 512 * zoom + zoom * K * (STAGE / 2)) + s * (p[i]! - c[i]!),
    ) as Pt;
  const f = (v: number) => String(+v.toFixed(3));
  const pt = (p: Pt) => `${f(tr(p)[0])},${f(tr(p)[1])}`;
  const path = (d: string) =>
    parse(d)
      .map((x) =>
        x.c === 'Z'
          ? 'Z'
          : x.c === 'A'
            ? `A${f(x.r * s)},${f(x.r * s)} 0 ${x.large} ${x.sweep} ${pt(x.p)}`
            : x.c + pt(x.p!),
      )
      .join('');
  const poly = (P: Pt[]) => 'M' + P.map(pt).join('L') + 'Z';

  const outline = /<clipPath id="ehx"><path d="([^"]+)"/.exec(mark)?.[1];
  const grad = /<linearGradient id="eh0"([^>]*)>(.*?)<\/linearGradient>/.exec(mark);
  const faces = /<g fill="#fff" clip-path="url\(#ehx\)">(.*?)<\/g>/.exec(mark)?.[1];
  const tick = /<g clip-path="url\(#ehx\)"><path d="([^"]+)" fill="#fff"\/>/.exec(mark)?.[1];
  if (!outline || !grad || faces === undefined || !tick)
    throw new Error('mark.svg: not the colour tool’s export');
  const g0 = tr([+attr(grad[1]!, 'x1')!, +attr(grad[1]!, 'y1')!]),
    g1 = tr([+attr(grad[1]!, 'x2')!, +attr(grad[1]!, 'y2')!]);
  const stops = [...grad[2]!.matchAll(/<stop offset="([^"]+)" stop-color="([^"]+)"\/>/g)].map(
    (m) => `                <item android:offset="${m[1]}" android:color="${argb(m[2]!)}" />`,
  );
  const hull = polygon(outline);
  const shades = [...faces.matchAll(/<path ([^>]*)\/>/g)].map((m) => {
    const t = m[1]!,
      P = cut(hull, polygon(attr(t, 'd')!));
    return `    <path android:fillColor="${argb(attr(t, 'fill') ?? '#fff')}" android:fillAlpha="${attr(t, 'fill-opacity') ?? 1}" android:pathData="${poly(P)}" />`;
  });
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- ${note} Written by assets/build.ts (pnpm assets) from assets/icon/mark.svg. -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:aapt="http://schemas.android.com/aapt"
    android:width="${size}dp"
    android:height="${size}dp"
    android:viewportWidth="${size}"
    android:viewportHeight="${size}">
    <path android:pathData="${path(outline)}">
        <aapt:attr name="android:fillColor">
            <gradient android:type="linear" android:startX="${f(g0[0])}" android:startY="${f(g0[1])}" android:endX="${f(g1[0])}" android:endY="${f(g1[1])}">
${stops.join('\n')}
            </gradient>
        </aapt:attr>
    </path>
${shades.join('\n')}
    <path android:fillColor="#FFFFFFFF" android:pathData="${path(tick)}" />
</vector>
`;
}

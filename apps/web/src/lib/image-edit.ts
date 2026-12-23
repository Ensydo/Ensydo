/**
 * The picture editor's model (ImageEditor.svelte, task NuaCwapz): an edit is a list of marks on the original picture's pixels, quarter turns and a
 * crop, kept apart from the picture and only applied at full size when saving (`render`). So a
 * big photo is never held as a big editable canvas, and undo is a step back in a list of `Doc`s.
 */

export type Pt = [number, number];
export type DrawTool = 'pen' | 'arrow' | 'box' | 'blur';
/** A mark, in the original picture's pixels; `size` is its line width there (blur: its squares, `blurSize`) */
export interface Op {
  tool: DrawTool;
  color: string;
  size: number;
  pts: Pt[];
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** Quarter turns counter-clockwise, the crop (in the turned picture's pixels) and the marks */
export interface Doc {
  turns: number;
  crop: Rect;
  ops: Op[];
}
/** A 2D affine matrix as canvas and DOMMatrix take it: [a, b, c, d, e, f] */
export type Matrix = [number, number, number, number, number, number];

/** The saved picture's long side at most (px) */
export const MAX_SIDE = 4096;

/** What can be edited: what every browser decodes and encodes (not HEIC; GIFs would lose their motion) */
export const editable = (type: string) =>
  type === 'image/jpeg' || type === 'image/png' || type === 'image/webp';

export const newDoc = (width: number, height: number): Doc => ({
  turns: 0,
  crop: { x: 0, y: 0, w: width, h: height },
  ops: [],
});

/** `m` after `n`: a point goes through `n` first */
export function multiply(m: Matrix, n: Matrix): Matrix {
  const [a, b, c, d, e, f] = m;
  const [A, B, C, D, E, F] = n;
  return [
    a * A + c * B,
    b * A + d * B,
    a * C + c * D,
    b * C + d * D,
    a * E + c * F + e,
    b * E + d * F + f,
  ];
}

export const apply = ([a, b, c, d, e, f]: Matrix, [x, y]: Pt): Pt => [
  a * x + c * y + e,
  b * x + d * y + f,
];

export function invert([a, b, c, d, e, f]: Matrix): Matrix {
  const det = a * d - b * c;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

/** How much `m` scales lengths (it only turns by quarters and scales evenly) */
export const scaleOf = (m: Matrix) => Math.hypot(m[0], m[1]);

/** Original pixels → the turned picture's pixels (`R`), and the turned picture's size */
export function work(turns: number, width: number, height: number) {
  let R: Matrix = [1, 0, 0, 1, 0, 0];
  let W = width;
  let H = height;
  for (let i = 0; i < turns % 4; i++) {
    // A quarter turn counter-clockwise: (x, y) → (y, W − x)
    R = multiply([0, -1, 1, 0, 0, W], R);
    [W, H] = [H, W];
  }
  return { R, W, H };
}

/** The doc turned a quarter counter-clockwise, its crop with it. */
export function rotated(doc: Doc, width: number, height: number): Doc {
  const { W } = work(doc.turns, width, height);
  const c = doc.crop;
  return { ...doc, turns: (doc.turns + 1) % 4, crop: { x: c.y, y: W - c.x - c.w, w: c.h, h: c.w } };
}

/** The biggest rect of aspect `r` (width / height) in `c`, centred in it. */
export function withAspect(c: Rect, r: number): Rect {
  let w = c.w;
  let h = w / r;
  if (h > c.h) {
    h = c.h;
    w = h * r;
  }
  return { x: c.x + (c.w - w) / 2, y: c.y + (c.h - h) / 2, w, h };
}

export const isFull = (c: Rect, W: number, H: number) =>
  Math.round(c.x) === 0 && Math.round(c.y) === 0 && Math.round(c.w) === W && Math.round(c.h) === H;

/** How a crop is grabbed: a corner (`tl`…), an edge (`t`, `l`…), `move`, or '' (not at all). */
export type Grip = '' | 'move' | 't' | 'b' | 'l' | 'r' | 'tl' | 'tr' | 'bl' | 'br';

/** What a finger at `p` grabs of the crop `r` (both on screen), `reach` px around its lines. */
export function grip(r: Rect, p: Pt, locked: boolean, reach = 28): Grip {
  const near = (a: number, b: number) => Math.abs(a - b) <= reach;
  const inX = p[0] > r.x - reach && p[0] < r.x + r.w + reach;
  const inY = p[1] > r.y - reach && p[1] < r.y + r.h + reach;
  if (!inX || !inY) return '';
  let g = '';
  if (near(p[1], r.y)) g += 't';
  else if (near(p[1], r.y + r.h)) g += 'b';
  if (near(p[0], r.x)) g += 'l';
  else if (near(p[0], r.x + r.w)) g += 'r';
  // A locked aspect resizes from the corners only.
  if (locked && g.length === 1) g = '';
  if (!g && p[0] > r.x && p[0] < r.x + r.w && p[1] > r.y && p[1] < r.y + r.h) g = 'move';
  return g as Grip;
}

/**
 * The crop `o` dragged by `d` (picture px) at `g`, kept in the W×H picture, at least `min` on a
 * side, and at `aspect` (from the opposite corner) when that's locked.
 */
export function dragged(
  o: Rect,
  g: Grip,
  d: Pt,
  W: number,
  H: number,
  min: number,
  aspect: number | null,
): Rect {
  if (!g) return o;
  const [dx, dy] = d;
  if (g === 'move')
    return {
      ...o,
      x: Math.min(W - o.w, Math.max(0, o.x + dx)),
      y: Math.min(H - o.h, Math.max(0, o.y + dy)),
    };
  let l = o.x;
  let t = o.y;
  let r = o.x + o.w;
  let b = o.y + o.h;
  if (g.includes('l')) l = Math.min(r - min, Math.max(0, l + dx));
  if (g.includes('r')) r = Math.max(l + min, Math.min(W, r + dx));
  if (g.includes('t')) t = Math.min(b - min, Math.max(0, t + dy));
  if (g.includes('b')) b = Math.max(t + min, Math.min(H, b + dy));
  if (aspect !== null) {
    // From the opposite corner, as big as the finger asks and the picture allows
    const left = g.includes('l');
    const top = g.includes('t');
    const ax = left ? o.x + o.w : o.x;
    const ay = top ? o.y + o.h : o.y;
    let w = Math.max(r - l, (b - t) * aspect);
    let h = w / aspect;
    const maxW = left ? ax : W - ax;
    const maxH = top ? ay : H - ay;
    if (w > maxW) [w, h] = [maxW, maxW / aspect];
    if (h > maxH) [w, h] = [maxH * aspect, maxH];
    l = left ? ax - w : ax;
    t = top ? ay - h : ay;
    r = l + w;
    b = t + h;
  }
  return { x: l, y: t, w: r - l, h: b - t };
}

/** A mark's first and last point */
export const ends = (op: Op): [Pt, Pt] => [op.pts[0]!, op.pts[op.pts.length - 1]!];

/**
 * A mark too small to mean anything (a tap with the arrow, box or blur); `scale`: how big the
 * picture is on screen. A blur drawn zoomed in may well be smaller than one of its squares, so
 * only what's a tap on screen is dropped.
 */
export function tiny(op: Op, scale = 1): boolean {
  if (op.tool === 'pen') return false;
  const [a, b] = ends(op);
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return op.tool === 'blur' ? length * scale < 8 : length < op.size * 2;
}

/**
 * Blur's squares in a W×H picture, by the picture's size and not by the zoom: zooming in on a
 * number to cover it doesn't make them small enough to read it (the Android app's `blurSquare`).
 */
export const blurSize = (W: number, H: number) =>
  Math.max(8, Math.min(Math.max(W, H) / 50, Math.min(W, H) / 20));

/**
 * What the edited picture is saved as: PNG stays PNG (screenshots: sharp text), the rest becomes
 * JPEG, its name's extension following.
 */
export function output(type: string, name: string): { type: string; name: string } {
  if (type === 'image/png') return { type, name };
  if (type === 'image/jpeg') return { type, name };
  const base = name.replace(/\.[^./]+$/, '');
  return { type: 'image/jpeg', name: `${base || 'picture'}.jpg` };
}

/** The saved picture's size for a crop: at most MAX_SIDE on the long side, and its scale */
export function outputSize(c: Rect): { width: number; height: number; scale: number } {
  const scale = Math.min(1, MAX_SIDE / Math.max(c.w, c.h));
  return {
    width: Math.max(1, Math.round(c.w * scale)),
    height: Math.max(1, Math.round(c.h * scale)),
    scale,
  };
}

/** Draws the marks; `M` takes original pixels to the canvas's. */
export function paintOps(g: CanvasRenderingContext2D, ops: Op[], M: Matrix) {
  for (const op of ops) {
    g.setTransform(...M);
    g.strokeStyle = g.fillStyle = op.color;
    g.lineWidth = op.size;
    g.lineCap = g.lineJoin = 'round';
    const [a, b] = ends(op);
    if (op.tool === 'pen') {
      const p = op.pts;
      g.beginPath();
      g.moveTo(a[0], a[1]);
      if (p.length < 3) g.lineTo(b[0] + 0.01, b[1]);
      for (let i = 1; i < p.length - 1; i++)
        g.quadraticCurveTo(
          p[i]![0],
          p[i]![1],
          (p[i]![0] + p[i + 1]![0]) / 2,
          (p[i]![1] + p[i + 1]![1]) / 2,
        );
      if (p.length >= 3) g.lineTo(b[0], b[1]);
      g.stroke();
    } else if (op.tool === 'box') {
      g.strokeRect(
        Math.min(a[0], b[0]),
        Math.min(a[1], b[1]),
        Math.abs(b[0] - a[0]),
        Math.abs(b[1] - a[1]),
      );
    } else if (op.tool === 'arrow') {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1) continue;
      const head = Math.min(len * 0.6, op.size * 4 + 8);
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      g.beginPath();
      g.moveTo(a[0], a[1]);
      g.lineTo(b[0] - Math.cos(ang) * head * 0.8, b[1] - Math.sin(ang) * head * 0.8);
      g.stroke();
      g.beginPath();
      g.moveTo(b[0], b[1]);
      for (const side of [1, -1]) {
        const t = ang + Math.PI - side * 0.45;
        g.lineTo(b[0] + Math.cos(t) * head, b[1] + Math.sin(t) * head);
      }
      g.closePath();
      g.fill();
      g.stroke();
    } else pixelate(g, op, M);
  }
}

/** Blur: what's under the box so far, in big squares (a real blur can be undone by software). */
function pixelate(g: CanvasRenderingContext2D, op: Op, M: Matrix) {
  const [a, b] = ends(op);
  const p1 = apply(M, a);
  const p2 = apply(M, b);
  const x = Math.round(Math.max(0, Math.min(p1[0], p2[0])));
  const y = Math.round(Math.max(0, Math.min(p1[1], p2[1])));
  const w = Math.round(Math.min(g.canvas.width, Math.max(p1[0], p2[0])) - x);
  const h = Math.round(Math.min(g.canvas.height, Math.max(p1[1], p2[1])) - y);
  if (w < 2 || h < 2) return;
  const cell = Math.max(4, op.size * scaleOf(M));
  const tmp = document.createElement('canvas');
  tmp.width = Math.max(1, Math.round(w / cell));
  tmp.height = Math.max(1, Math.round(h / cell));
  const t = tmp.getContext('2d')!;
  // Averaged, so thin text turns into grey squares rather than vanishing
  t.imageSmoothingQuality = 'high';
  t.drawImage(g.canvas, x, y, w, h, 0, 0, tmp.width, tmp.height);
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.imageSmoothingEnabled = false;
  // In place of what was there: over a see-through picture, blending would leave the text readable
  g.clearRect(x, y, w, h);
  g.drawImage(tmp, 0, 0, tmp.width, tmp.height, x, y, w, h);
  g.restore();
}

/** The edited picture at full size (at most MAX_SIDE), as `type` (`output`'s). */
export function render(image: ImageBitmap, doc: Doc, type: string): Promise<Blob> {
  const { R } = work(doc.turns, image.width, image.height);
  const c = doc.crop;
  const size = outputSize(c);
  const out = document.createElement('canvas');
  out.width = size.width;
  out.height = size.height;
  const g = out.getContext('2d')!;
  const M = multiply([size.scale, 0, 0, size.scale, -c.x * size.scale, -c.y * size.scale], R);
  g.setTransform(...M);
  g.imageSmoothingQuality = 'high';
  g.drawImage(image, 0, 0);
  paintOps(g, doc.ops, M);
  return new Promise((resolve, reject) =>
    out.toBlob((b) => (b ? resolve(b) : reject(new Error('encoding the picture'))), type, 0.92),
  );
}

<script lang="ts" module>
  export type Variant = 'tabs' | 'row';
</script>

<script lang="ts">
  import { onMount } from 'svelte';
  import Crop from '@lucide/svelte/icons/crop';
  import Grid3x3 from '@lucide/svelte/icons/grid-3x3';
  import MoveUpRight from '@lucide/svelte/icons/move-up-right';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Redo2 from '@lucide/svelte/icons/redo-2';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import Square from '@lucide/svelte/icons/square';
  import Undo2 from '@lucide/svelte/icons/undo-2';
  import X from '@lucide/svelte/icons/x';

  /**
   * The editor of the image editor lab: crop (with rotate) and draw (pen, arrow, box, blur) on
   * a canvas, undo and redo, Save makes a new file. Edits are kept as a list of operations on the
   * original picture's pixels and only applied at full size when saving (at most 4096 px on the
   * long side), so a big photo is never held as a big editable canvas. One finger draws, two pinch
   * and pan; crop shows the whole picture.
   */
  let {
    image,
    type,
    variant,
    saveLabel = 'Save',
    onsave,
    oncancel,
  }: {
    image: ImageBitmap;
    /** The original's MIME type: PNG stays PNG (screenshots), the rest becomes JPEG */
    type: string;
    variant: Variant;
    saveLabel?: string;
    /** `null`: nothing was changed (keep the original file) */
    onsave: (blob: Blob | null) => void;
    oncancel: () => void;
  } = $props();

  type Pt = [number, number];
  type DrawTool = 'pen' | 'arrow' | 'box' | 'blur';
  type Tool = 'crop' | DrawTool;
  /** A mark, in the original picture's pixels; `size` is its line width there */
  interface Op {
    tool: DrawTool;
    color: string;
    size: number;
    pts: Pt[];
  }
  interface Rect {
    x: number;
    y: number;
    w: number;
    h: number;
  }
  /** Quarter turns counter-clockwise, the crop (in the turned picture's pixels) and the marks */
  interface Doc {
    turns: number;
    crop: Rect;
    ops: Op[];
  }

  const COLORS = [
    '#ef4444',
    '#f97316',
    '#facc15',
    '#22c55e',
    '#14b8a6',
    '#3b82f6',
    '#8b5cf6',
    '#ec4899',
    '#ffffff',
    '#111111',
  ];
  /** Line widths on screen (px) when drawn */
  const SIZES = [3, 6, 12];
  const ASPECTS: [string, number | null][] = [
    ['Free', null],
    ['Square', 1],
    ['4:3', 4 / 3],
    ['3:4', 3 / 4],
    ['16:9', 16 / 9],
  ];
  const MAX_SIDE = 4096;
  const BG = '#09090b';

  // svelte-ignore state_referenced_locally
  const start: Doc = { turns: 0, crop: { x: 0, y: 0, w: image.width, h: image.height }, ops: [] };
  let doc = $state.raw<Doc>(start);
  let past = $state.raw<Doc[]>([]);
  let future = $state.raw<Doc[]>([]);

  let tool = $state<Tool | null>(null);
  /** The tabs variant's Draw remembers its tool */
  let drawTool = $state<DrawTool>('pen');
  let color = $state(COLORS[0]!);
  let size = $state(SIZES[1]!);
  let aspect = $state<number | null>(null);
  let confirming = $state(false);
  /** The colours, shown in place of the draw options */
  let palette = $state(false);
  let saving = $state(false);

  let canvas: HTMLCanvasElement;
  let cw = $state(0);
  let ch = $state(0);
  let zoom = 1;
  let pan = { x: 0, y: 0 };
  /** The mark being drawn */
  let live: Op | null = null;
  let cropDrag: { kind: string; from: Pt; rect: Rect; before: Doc } | null = null;

  const isDraw = (t: Tool | null): t is DrawTool => t !== null && t !== 'crop';
  /** A mark's first and last point */
  const ends = (op: Op): [Pt, Pt] => [op.pts[0]!, op.pts[op.pts.length - 1]!];
  const changed = $derived(doc !== start);

  /** Original pixels → the turned picture's pixels, and its size */
  function work(d: Doc) {
    let m = new DOMMatrix();
    let W = image.width;
    let H = image.height;
    for (let i = 0; i < d.turns; i++) {
      m = new DOMMatrix([0, -1, 1, 0, 0, W]).multiply(m);
      [W, H] = [H, W];
    }
    return { R: m, W, H };
  }

  /** The turned picture's pixels → the canvas (CSS px) */
  function view(): DOMMatrix {
    const { W, H } = work(doc);
    const crop = tool === 'crop';
    const r = crop ? { x: 0, y: 0, w: W, h: H } : doc.crop;
    const pad = crop ? 28 : 12;
    const s = Math.min((cw - 2 * pad) / r.w, (ch - 2 * pad) / r.h);
    const fit = new DOMMatrix()
      .translate(cw / 2, ch / 2)
      .scale(s)
      .translate(-(r.x + r.w / 2), -(r.y + r.h / 2));
    if (crop) return fit;
    return new DOMMatrix()
      .translate(cw / 2 + pan.x, ch / 2 + pan.y)
      .scale(zoom)
      .translate(-cw / 2, -ch / 2)
      .multiply(fit);
  }

  function commit(next: Doc, before = doc) {
    past = [...past, before];
    future = [];
    doc = next;
  }
  function undo() {
    if (!past.length) return;
    future = [doc, ...future];
    doc = past[past.length - 1]!;
    past = past.slice(0, -1);
  }
  function redo() {
    if (!future.length) return;
    past = [...past, doc];
    doc = future[0]!;
    future = future.slice(1);
  }

  function paintOps(g: CanvasRenderingContext2D, ops: Op[], M: DOMMatrix) {
    for (const op of ops) {
      g.setTransform(M);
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
        const base: Pt = [b[0] - Math.cos(ang) * head * 0.8, b[1] - Math.sin(ang) * head * 0.8];
        g.beginPath();
        g.moveTo(a[0], a[1]);
        g.lineTo(base[0], base[1]);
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
      } else {
        // Blur: what's under the box so far, in big squares (pixelated; a real blur can be undone)
        const p1 = M.transformPoint({ x: a[0], y: a[1] });
        const p2 = M.transformPoint({ x: b[0], y: b[1] });
        const x = Math.round(Math.min(p1.x, p2.x));
        const y = Math.round(Math.min(p1.y, p2.y));
        const w = Math.round(Math.abs(p2.x - p1.x));
        const h = Math.round(Math.abs(p2.y - p1.y));
        if (w < 2 || h < 2) continue;
        const scale = Math.hypot(M.a, M.b);
        const cell = Math.max(4, op.size * 1.2 * scale);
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
        g.drawImage(tmp, 0, 0, tmp.width, tmp.height, x, y, w, h);
        g.restore();
      }
    }
  }

  let frame = 0;
  function paint() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
  }
  function draw() {
    if (!canvas || !cw || !ch) return;
    const dpr = devicePixelRatio || 1;
    if (canvas.width !== Math.round(cw * dpr)) canvas.width = Math.round(cw * dpr);
    if (canvas.height !== Math.round(ch * dpr)) canvas.height = Math.round(ch * dpr);
    const g = canvas.getContext('2d')!;
    const D = new DOMMatrix().scale(dpr);
    const V = D.multiply(view());
    const M = V.multiply(work(doc).R);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = BG;
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.save();
    if (tool !== 'crop') {
      g.setTransform(V);
      g.beginPath();
      g.rect(doc.crop.x, doc.crop.y, doc.crop.w, doc.crop.h);
      g.clip();
    }
    g.setTransform(M);
    g.imageSmoothingQuality = 'high';
    g.drawImage(image, 0, 0);
    paintOps(g, live ? [...doc.ops, live] : doc.ops, M);
    g.restore();
    if (tool === 'crop') {
      const r = screenCrop();
      g.setTransform(D);
      g.fillStyle = 'rgb(0 0 0 / 0.6)';
      g.beginPath();
      g.rect(0, 0, cw, ch);
      g.rect(r.x, r.y, r.w, r.h);
      g.fill('evenodd');
      g.strokeStyle = 'rgb(255 255 255 / 0.9)';
      g.lineWidth = 1;
      g.strokeRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1);
      if (cropDrag) {
        g.strokeStyle = 'rgb(255 255 255 / 0.4)';
        g.beginPath();
        for (const f of [1 / 3, 2 / 3]) {
          g.moveTo(r.x + r.w * f, r.y);
          g.lineTo(r.x + r.w * f, r.y + r.h);
          g.moveTo(r.x, r.y + r.h * f);
          g.lineTo(r.x + r.w, r.y + r.h * f);
        }
        g.stroke();
      }
      g.strokeStyle = '#fff';
      g.lineWidth = 4;
      g.lineCap = 'square';
      const L = Math.min(20, r.w / 3, r.h / 3);
      g.beginPath();
      for (const [cx, cy, dx, dy] of [
        [r.x, r.y, 1, 1],
        [r.x + r.w, r.y, -1, 1],
        [r.x, r.y + r.h, 1, -1],
        [r.x + r.w, r.y + r.h, -1, -1],
      ] as const) {
        g.moveTo(cx, cy + dy * L);
        g.lineTo(cx, cy);
        g.lineTo(cx + dx * L, cy);
      }
      if (aspect === null)
        for (const [x1, y1, x2, y2] of [
          [r.x + r.w / 2 - 10, r.y, r.x + r.w / 2 + 10, r.y],
          [r.x + r.w / 2 - 10, r.y + r.h, r.x + r.w / 2 + 10, r.y + r.h],
          [r.x, r.y + r.h / 2 - 10, r.x, r.y + r.h / 2 + 10],
          [r.x + r.w, r.y + r.h / 2 - 10, r.x + r.w, r.y + r.h / 2 + 10],
        ] as const) {
          g.moveTo(x1, y1);
          g.lineTo(x2, y2);
        }
      g.stroke();
    }
  }

  $effect(() => {
    void [doc, tool, cw, ch, aspect];
    paint();
  });

  function screenCrop(): Rect {
    const V = view();
    const c = doc.crop;
    const a = V.transformPoint({ x: c.x, y: c.y });
    const b = V.transformPoint({ x: c.x + c.w, y: c.y + c.h });
    return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
  }

  function choose(t: Tool) {
    tool = tool === t && variant === 'row' ? null : t;
    palette = false;
    if (isDraw(tool)) drawTool = tool;
    zoom = 1;
    pan = { x: 0, y: 0 };
  }

  function rotate() {
    const { W } = work(doc);
    const c = doc.crop;
    commit({
      ...doc,
      turns: (doc.turns + 1) % 4,
      crop: { x: c.y, y: W - c.x - c.w, w: c.h, h: c.w },
    });
    if (aspect) aspect = 1 / aspect;
  }

  function setAspect(r: number | null) {
    aspect = r;
    if (r === null) return;
    const c = doc.crop;
    let w = c.w;
    let h = w / r;
    if (h > c.h) {
      h = c.h;
      w = h * r;
    }
    commit({ ...doc, crop: { x: c.x + (c.w - w) / 2, y: c.y + (c.h - h) / 2, w, h } });
  }

  const full = $derived.by(() => {
    const { W, H } = work(doc);
    const c = doc.crop;
    return c.x === 0 && c.y === 0 && Math.round(c.w) === W && Math.round(c.h) === H;
  });
  function resetCrop() {
    const { W, H } = work(doc);
    aspect = null;
    commit({ ...doc, crop: { x: 0, y: 0, w: W, h: H } });
  }

  // Pointers: one draws (or moves the crop), two pinch and pan.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not state, only read in handlers
  const pointers = new Map<number, Pt>();
  let pinch: { dist: number; mid: Pt; zoom: number; pan: { x: number; y: number } } | null = null;
  /** A pinch ended: ignore the finger left until it lifts */
  let spent = false;

  const local = (e: PointerEvent): Pt => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  function toImage(p: Pt): Pt {
    const q = view().multiply(work(doc).R).inverse().transformPoint({ x: p[0], y: p[1] });
    return [q.x, q.y];
  }
  const two = () => {
    const [a, b] = [...pointers.values()] as [Pt, Pt];
    return {
      dist: Math.hypot(b[0] - a[0], b[1] - a[1]),
      mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as Pt,
    };
  };

  function down(e: PointerEvent) {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, local(e));
    if (pointers.size === 2) {
      live = null;
      if (cropDrag) {
        doc = cropDrag.before;
        cropDrag = null;
      }
      if (tool !== 'crop') pinch = { ...two(), zoom, pan: { ...pan } };
      paint();
      return;
    }
    if (pointers.size > 2 || spent) return;
    const p = local(e);
    if (tool === 'crop') startCrop(p);
    else if (isDraw(tool)) {
      const scale = Math.hypot(view().multiply(work(doc).R).a, view().multiply(work(doc).R).b);
      live = { tool, color, size: (tool === 'blur' ? 10 : size) / scale, pts: [toImage(p)] };
    }
  }

  function move(e: PointerEvent) {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, local(e));
    if (pinch && pointers.size === 2) {
      const { dist, mid } = two();
      const z = Math.min(8, Math.max(1, pinch.zoom * (dist / pinch.dist)));
      const C: Pt = [cw / 2, ch / 2];
      // The point under the pinch's start stays under the fingers
      const p: Pt = [
        (pinch.mid[0] - C[0] - pinch.pan.x) / pinch.zoom + C[0],
        (pinch.mid[1] - C[1] - pinch.pan.y) / pinch.zoom + C[1],
      ];
      zoom = z;
      pan =
        z === 1
          ? { x: 0, y: 0 }
          : { x: mid[0] - C[0] - z * (p[0] - C[0]), y: mid[1] - C[1] - z * (p[1] - C[1]) };
      paint();
      return;
    }
    const p = local(e);
    if (live) {
      const q = toImage(p);
      if (live.tool === 'pen') {
        const last = ends(live)[1];
        const scale = Math.hypot(view().multiply(work(doc).R).a, view().multiply(work(doc).R).b);
        if (Math.hypot(q[0] - last[0], q[1] - last[1]) * scale >= 1.5) live.pts.push(q);
      } else live.pts = [ends(live)[0], q];
      paint();
    } else if (cropDrag) dragCrop(p);
  }

  function up(e: PointerEvent) {
    if (!pointers.delete(e.pointerId)) return;
    if (pinch) {
      pinch = null;
      spent = pointers.size > 0;
      return;
    }
    if (pointers.size === 0) spent = false;
    if (live) {
      const op = live;
      live = null;
      const [a, b] = ends(op);
      const tiny = op.tool !== 'pen' && Math.hypot(b[0] - a[0], b[1] - a[1]) < op.size * 2;
      if (!tiny) commit({ ...doc, ops: [...doc.ops, op] });
      paint();
    } else if (cropDrag) {
      const { before } = cropDrag;
      cropDrag = null;
      if (doc !== before) commit(doc, before);
      paint();
    }
  }

  function wheel(e: WheelEvent) {
    if (!isDraw(tool) && tool !== null) return;
    e.preventDefault();
    const [mx, my] = [e.offsetX, e.offsetY];
    const C: Pt = [cw / 2, ch / 2];
    const z = Math.min(8, Math.max(1, zoom * Math.exp(-e.deltaY / 400)));
    const p: Pt = [(mx - C[0] - pan.x) / zoom + C[0], (my - C[1] - pan.y) / zoom + C[1]];
    zoom = z;
    pan =
      z === 1
        ? { x: 0, y: 0 }
        : { x: mx - C[0] - z * (p[0] - C[0]), y: my - C[1] - z * (p[1] - C[1]) };
    paint();
  }

  function startCrop(p: Pt) {
    const r = screenCrop();
    const near = (a: number, b: number, d: number) => Math.abs(a - b) <= d;
    const left = near(p[0], r.x, 28);
    const right = near(p[0], r.x + r.w, 28);
    const top = near(p[1], r.y, 28);
    const bottom = near(p[1], r.y + r.h, 28);
    const inX = p[0] > r.x - 28 && p[0] < r.x + r.w + 28;
    const inY = p[1] > r.y - 28 && p[1] < r.y + r.h + 28;
    let kind = '';
    if (inX && inY) {
      if (top || bottom) kind += top ? 't' : 'b';
      if (left || right) kind += left ? 'l' : 'r';
      if (aspect !== null && kind.length === 1) kind = '';
      if (!kind && p[0] > r.x && p[0] < r.x + r.w && p[1] > r.y && p[1] < r.y + r.h) kind = 'move';
    }
    if (kind) cropDrag = { kind, from: p, rect: doc.crop, before: doc };
  }

  function dragCrop(p: Pt) {
    if (!cropDrag) return;
    const { W, H } = work(doc);
    const s = view().a || view().b;
    const dx = (p[0] - cropDrag.from[0]) / Math.abs(s);
    const dy = (p[1] - cropDrag.from[1]) / Math.abs(s);
    const o = cropDrag.rect;
    const min = 48 / Math.abs(s);
    const k = cropDrag.kind;
    let next: Rect;
    if (k === 'move') {
      next = {
        ...o,
        x: Math.min(W - o.w, Math.max(0, o.x + dx)),
        y: Math.min(H - o.h, Math.max(0, o.y + dy)),
      };
    } else {
      let l = o.x;
      let t = o.y;
      let r = o.x + o.w;
      let b = o.y + o.h;
      if (k.includes('l')) l = Math.min(r - min, Math.max(0, l + dx));
      if (k.includes('r')) r = Math.max(l + min, Math.min(W, r + dx));
      if (k.includes('t')) t = Math.min(b - min, Math.max(0, t + dy));
      if (k.includes('b')) b = Math.max(t + min, Math.min(H, b + dy));
      if (aspect !== null) {
        // From the opposite corner, as big as the finger asks and the picture allows
        const ax = k.includes('l') ? o.x + o.w : o.x;
        const ay = k.includes('t') ? o.y + o.h : o.y;
        let nw = r - l;
        let nh = b - t;
        nw = Math.max(nw, nh * aspect);
        nh = nw / aspect;
        const maxW = k.includes('l') ? ax : W - ax;
        const maxH = k.includes('t') ? ay : H - ay;
        if (nw > maxW) [nw, nh] = [maxW, maxW / aspect];
        if (nh > maxH) [nw, nh] = [maxH * aspect, maxH];
        l = k.includes('l') ? ax - nw : ax;
        t = k.includes('t') ? ay - nh : ay;
        r = l + nw;
        b = t + nh;
      }
      next = { x: l, y: t, w: r - l, h: b - t };
    }
    doc = { ...doc, crop: next };
  }

  async function save() {
    if (!changed) return onsave(null);
    saving = true;
    const { R } = work(doc);
    const c = doc.crop;
    const s = Math.min(1, MAX_SIDE / Math.max(c.w, c.h));
    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.round(c.w * s));
    out.height = Math.max(1, Math.round(c.h * s));
    const g = out.getContext('2d')!;
    const M = new DOMMatrix().scale(s).translate(-c.x, -c.y).multiply(R);
    g.setTransform(M);
    g.imageSmoothingQuality = 'high';
    g.drawImage(image, 0, 0);
    paintOps(g, doc.ops, M);
    const png = type === 'image/png';
    out.toBlob(
      (b) => {
        saving = false;
        onsave(b);
      },
      png ? 'image/png' : 'image/jpeg',
      0.92,
    );
  }

  function cancel() {
    if (changed) confirming = true;
    else oncancel();
  }

  onMount(() => () => cancelAnimationFrame(frame));

  const toolButton =
    'flex flex-col items-center gap-1 rounded-xl px-3 py-1.5 text-[11px] font-medium';
  const DRAW_TOOLS: [DrawTool, string, typeof Pencil][] = [
    ['pen', 'Pen', Pencil],
    ['arrow', 'Arrow', MoveUpRight],
    ['box', 'Box', Square],
    ['blur', 'Blur', Grid3x3],
  ];
</script>

<svelte:window
  onkeydown={(e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if (e.key === 'Escape') cancel();
  }}
/>

<div
  class="absolute inset-0 z-30 flex flex-col bg-zinc-950 text-white select-none"
  data-testid="image-editor"
>
  <div class="flex h-14 shrink-0 items-center gap-1 px-2">
    <button
      type="button"
      class="grid size-10 place-items-center rounded-full hover:bg-white/10"
      aria-label="Cancel"
      onclick={cancel}><X class="size-5" /></button
    >
    <div class="flex flex-1 justify-center gap-1">
      <button
        type="button"
        class="grid size-10 place-items-center rounded-full hover:bg-white/10 disabled:opacity-30"
        aria-label="Undo"
        disabled={!past.length}
        onclick={undo}><Undo2 class="size-5" /></button
      >
      <button
        type="button"
        class="grid size-10 place-items-center rounded-full hover:bg-white/10 disabled:opacity-30"
        aria-label="Redo"
        disabled={!future.length}
        onclick={redo}><Redo2 class="size-5" /></button
      >
    </div>
    <button
      type="button"
      class="h-9 rounded-full bg-white px-4 text-sm font-semibold text-zinc-950 disabled:opacity-60"
      disabled={saving}
      onclick={save}
      data-testid="image-editor-save">{saveLabel}</button
    >
  </div>

  <div class="relative min-h-0 flex-1" bind:clientWidth={cw} bind:clientHeight={ch}>
    <canvas
      bind:this={canvas}
      class="absolute inset-0 size-full touch-none"
      style:cursor={tool === 'crop' ? 'move' : isDraw(tool) ? 'crosshair' : 'default'}
      onpointerdown={down}
      onpointermove={move}
      onpointerup={up}
      onpointercancel={up}
      onwheel={wheel}
      data-testid="image-editor-canvas"
    ></canvas>
  </div>

  <div class="shrink-0 pb-[max(env(safe-area-inset-bottom),0.75rem)]">
    <!-- The chosen tool's options -->
    <div class="flex h-12 items-center gap-1 overflow-x-auto px-3">
      {#if tool === 'crop'}
        {#each ASPECTS as [label, r] (label)}
          <button
            type="button"
            class={[
              'shrink-0 rounded-full px-3 py-1 text-xs font-medium',
              aspect === r ? 'bg-white text-zinc-950' : 'bg-white/10',
            ]}
            onclick={() => setAspect(r)}>{label}</button
          >
        {/each}
        <span class="flex-1"></span>
        {#if !full || doc.turns}
          <button
            type="button"
            class="shrink-0 rounded-full bg-white/10 px-3 py-1 text-xs font-medium"
            onclick={resetCrop}>Reset</button
          >
        {/if}
        <button
          type="button"
          class="grid size-9 shrink-0 place-items-center rounded-full bg-white/10"
          aria-label="Rotate left"
          onclick={rotate}><RotateCcw class="size-4" /></button
        >
      {:else if isDraw(tool) && palette}
        <div class="flex w-full justify-center gap-1">
          {#each COLORS as c (c)}
            <button
              type="button"
              class={[
                'mx-0.5 size-6 shrink-0 rounded-full ring-offset-2 ring-offset-zinc-950',
                color === c ? 'ring-2 ring-white' : 'ring-1 ring-white/30',
              ]}
              style:background={c}
              aria-label="Colour {c}"
              aria-pressed={color === c}
              onclick={() => {
                color = c;
                palette = false;
              }}
            ></button>
          {/each}
        </div>
      {:else if isDraw(tool)}
        {#if variant === 'tabs'}
          {#each DRAW_TOOLS as [t, label, Icon] (t)}
            <button
              type="button"
              class={[
                'grid size-8 shrink-0 place-items-center rounded-full',
                tool === t ? 'bg-white text-zinc-950' : 'bg-white/10',
              ]}
              aria-label={label}
              aria-pressed={tool === t}
              onclick={() => choose(t)}><Icon class="size-4" /></button
            >
          {/each}
          <span class="mx-1 h-6 w-px shrink-0 bg-white/20"></span>
        {/if}
        {#if tool !== 'blur'}
          <button
            type="button"
            class="mx-0.5 size-6 shrink-0 rounded-full ring-2 ring-white/60 ring-offset-2 ring-offset-zinc-950"
            style:background={color}
            aria-label="Colour"
            onclick={() => (palette = true)}
          ></button>
          <span class="mx-1 h-6 w-px shrink-0 bg-white/20"></span>
          <button
            type="button"
            class="grid size-8 shrink-0 place-items-center rounded-full bg-white/10"
            aria-label="Line width"
            onclick={() => (size = SIZES[(SIZES.indexOf(size) + 1) % SIZES.length]!)}
          >
            <span
              class="rounded-full bg-white"
              style:width="{size + 2}px"
              style:height="{size + 2}px"
            ></span>
          </button>
        {:else}
          <span class="text-xs text-white/60">Drag over what to hide</span>
        {/if}
      {:else}
        <span class="w-full text-center text-xs text-white/50">Pinch to zoom</span>
      {/if}
    </div>

    <!-- The tools -->
    <div class="flex justify-center gap-2 px-3 pt-1">
      {#if variant === 'tabs'}
        <button
          type="button"
          class={[toolButton, 'w-24', tool === 'crop' ? 'bg-white/15' : 'text-white/70']}
          onclick={() => choose('crop')}><Crop class="size-5" />Crop</button
        >
        <button
          type="button"
          class={[toolButton, 'w-24', isDraw(tool) ? 'bg-white/15' : 'text-white/70']}
          onclick={() => choose(drawTool)}><Pencil class="size-5" />Draw</button
        >
      {:else}
        <button
          type="button"
          class={[toolButton, tool === 'crop' ? 'bg-white/15' : 'text-white/70']}
          onclick={() => choose('crop')}><Crop class="size-5" />Crop</button
        >
        {#each DRAW_TOOLS as [t, label, Icon] (t)}
          <button
            type="button"
            class={[toolButton, tool === t ? 'bg-white/15' : 'text-white/70']}
            onclick={() => choose(t)}><Icon class="size-5" />{label}</button
          >
        {/each}
      {/if}
    </div>
  </div>

  {#if confirming}
    <div class="absolute inset-0 z-10 grid place-items-center bg-black/60 p-6">
      <div class="w-full max-w-xs rounded-2xl bg-zinc-900 p-4 text-sm">
        <p class="font-semibold">Discard your edits?</p>
        <div class="mt-4 flex justify-end gap-2">
          <button
            type="button"
            class="rounded-full px-3 py-1.5 hover:bg-white/10"
            onclick={() => (confirming = false)}>Keep editing</button
          >
          <button
            type="button"
            class="rounded-full bg-red-500 px-3 py-1.5 font-semibold"
            onclick={oncancel}>Discard</button
          >
        </div>
      </div>
    </div>
  {/if}
</div>

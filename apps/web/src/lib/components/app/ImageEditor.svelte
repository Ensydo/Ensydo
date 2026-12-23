<script lang="ts">
  /* eslint-disable ensydo-style/tokens -- an editor with its own fixed dark palette (data) */
  import { onMount, untrack } from 'svelte';
  import Crop from '@lucide/svelte/icons/crop';
  import Grid3x3 from '@lucide/svelte/icons/grid-3x3';
  import MoveUpRight from '@lucide/svelte/icons/move-up-right';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Redo2 from '@lucide/svelte/icons/redo-2';
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
  import Square from '@lucide/svelte/icons/square';
  import Undo2 from '@lucide/svelte/icons/undo-2';
  import X from '@lucide/svelte/icons/x';
  import { backCloses, backEntry } from '#lib/back.svelte.js';
  import { holdDarkBars } from '#lib/dark-bars.js';
  import { m } from '#lib/i18n.js';
  import {
    apply,
    blurSize,
    dragged,
    grip,
    invert,
    isFull,
    multiply,
    newDoc,
    paintOps,
    rotated,
    render,
    scaleOf,
    tiny,
    withAspect,
    work,
    type Doc,
    type DrawTool,
    type Grip,
    type Matrix,
    type Op,
    type Pt,
    type Rect,
  } from '#lib/image-edit.js';
  import { touchOnly } from '#lib/pointer.js';

  /**
   * The picture editor (lib/image-editor.svelte.ts opens it; task NuaCwapz,
   * "Crop · Draw"): full screen and dark like the viewer, over it.
   * Two tabs: Crop (aspect, rotate) shows the whole picture with the crop on it; Draw (pen, arrow,
   * box, blur; colour and width) shows what's cropped, one finger draws, two pinch and pan (the
   * wheel zooms). Undo and redo at the top, ⌘Z too. The edits stay a list (lib/image-edit.ts)
   * until Save renders them at full size; closing with edits asks first, Back and Escape too.
   */
  let {
    image,
    type,
    done,
  }: {
    image: ImageBitmap;
    /** What it's saved as (lib/image-edit.ts `output`) */
    type: string;
    /** The edited picture (on its way: it's encoded once closed), or null: closed, or saved without a change */
    done: (blob: Blob | null | Promise<Blob | null>) => void;
  } = $props();

  type Tool = 'crop' | DrawTool;

  const COLORS: [string, () => string][] = [
    ['#ef4444', m.color_red],
    ['#f97316', m.color_orange],
    ['#facc15', m.color_yellow],
    ['#22c55e', m.color_green],
    ['#14b8a6', m.color_teal],
    ['#3b82f6', m.color_blue],
    ['#8b5cf6', m.color_purple],
    ['#ec4899', m.color_pink],
    ['#ffffff', m.editor_white],
    ['#111111', m.editor_black],
  ];
  /** Line widths on screen (px) when drawn */
  const SIZES = [3, 6, 12];
  const ASPECTS: [() => string, number | null][] = [
    [m.editor_free, null],
    [m.editor_square, 1],
    [() => '4:3', 4 / 3],
    [() => '3:4', 3 / 4],
    [() => '16:9', 16 / 9],
  ];
  const BG = '#09090b';
  const DRAW_TOOLS: [DrawTool, () => string, typeof Pencil][] = [
    ['pen', m.editor_pen, Pencil],
    ['arrow', m.editor_arrow, MoveUpRight],
    ['box', m.editor_box, Square],
    ['blur', m.editor_blur, Grid3x3],
  ];

  const start: Doc = untrack(() => newDoc(image.width, image.height));
  let doc = $state.raw<Doc>(start);
  let past = $state.raw<Doc[]>([]);
  let future = $state.raw<Doc[]>([]);

  let tool = $state<Tool | null>(null);
  /** Draw remembers its tool */
  let drawTool = $state<DrawTool>('pen');
  let color = $state(COLORS[0]![0]);
  let size = $state(SIZES[1]!);
  let aspect = $state<number | null>(null);
  /** The colours, shown in place of the draw options */
  let palette = $state(false);
  let confirming = $state(false);

  let root = $state<HTMLElement>();
  let canvas = $state<HTMLCanvasElement>();
  let cw = $state(0);
  let ch = $state(0);
  let zoom = 1;
  let pan: Pt = [0, 0];
  /** The mark being drawn */
  let live: Op | null = null;
  let cropDrag: { grip: Grip; from: Pt; rect: Rect; before: Doc } | null = null;

  const isDraw = (t: Tool | null): t is DrawTool => t !== null && t !== 'crop';
  const changed = $derived(doc !== start && JSON.stringify(doc) !== JSON.stringify(start));
  const turned = $derived(work(doc.turns, image.width, image.height));
  const full = $derived(isFull(doc.crop, turned.W, turned.H));

  /** The turned picture's pixels → the canvas (CSS px) */
  function view(): Matrix {
    const { W, H } = turned;
    const cropping = tool === 'crop';
    const r = cropping ? { x: 0, y: 0, w: W, h: H } : doc.crop;
    const pad = cropping ? 28 : 12;
    const s = Math.min((cw - 2 * pad) / r.w, (ch - 2 * pad) / r.h);
    const fit: Matrix = [s, 0, 0, s, cw / 2 - s * (r.x + r.w / 2), ch / 2 - s * (r.y + r.h / 2)];
    if (cropping) return fit;
    const z: Matrix = [
      zoom,
      0,
      0,
      zoom,
      cw / 2 + pan[0] - (zoom * cw) / 2,
      ch / 2 + pan[1] - (zoom * ch) / 2,
    ];
    return multiply(z, fit);
  }
  /** Original pixels → the canvas (CSS px) */
  const toScreen = () => multiply(view(), turned.R);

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

  let frame = 0;
  function paint() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
  }
  function draw() {
    if (!canvas || !cw || !ch) return;
    const dpr = devicePixelRatio || 1;
    const w = Math.round(cw * dpr);
    const h = Math.round(ch * dpr);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const g = canvas.getContext('2d')!;
    const D: Matrix = [dpr, 0, 0, dpr, 0, 0];
    const V = multiply(D, view());
    const M = multiply(V, turned.R);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = BG;
    g.fillRect(0, 0, w, h);
    g.save();
    if (tool !== 'crop') {
      g.setTransform(...V);
      g.beginPath();
      g.rect(doc.crop.x, doc.crop.y, doc.crop.w, doc.crop.h);
      g.clip();
    }
    g.setTransform(...M);
    g.imageSmoothingQuality = 'high';
    g.drawImage(image, 0, 0);
    paintOps(g, live ? [...doc.ops, live] : doc.ops, M);
    g.restore();
    if (tool === 'crop') drawCrop(g, D);
  }

  function drawCrop(g: CanvasRenderingContext2D, D: Matrix) {
    const r = screenCrop();
    g.setTransform(...D);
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
    // Free: the edges can be pulled too.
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

  $effect(() => {
    void [doc, tool, cw, ch, aspect, canvas];
    paint();
  });

  function screenCrop(): Rect {
    const V = view();
    const c = doc.crop;
    const a = apply(V, [c.x, c.y]);
    const b = apply(V, [c.x + c.w, c.y + c.h]);
    return { x: a[0], y: a[1], w: b[0] - a[0], h: b[1] - a[1] };
  }

  function choose(t: Tool) {
    tool = t;
    palette = false;
    if (isDraw(t)) drawTool = t;
    zoom = 1;
    pan = [0, 0];
  }

  function rotate() {
    commit(rotated(doc, image.width, image.height));
    if (aspect) aspect = 1 / aspect;
  }

  function setAspect(r: number | null) {
    aspect = r;
    if (r !== null) commit({ ...doc, crop: withAspect(doc.crop, r) });
  }

  function resetCrop() {
    aspect = null;
    commit({ ...doc, turns: 0, crop: newDoc(image.width, image.height).crop });
  }

  // Pointers: one draws (or moves the crop), two pinch and pan.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not state, read in handlers only
  const pointers = new Map<number, Pt>();
  let pinch: { dist: number; mid: Pt; zoom: number; pan: Pt } | null = null;
  /** A pinch ended: the finger left does nothing until it lifts */
  let spent = false;

  const local = (e: { clientX: number; clientY: number }): Pt => {
    const r = canvas!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const toImage = (p: Pt) => apply(invert(toScreen()), p);
  function two() {
    const [a, b] = [...pointers.values()] as [Pt, Pt];
    return {
      dist: Math.hypot(b[0] - a[0], b[1] - a[1]),
      mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as Pt,
    };
  }
  /** Zoomed to `z` with the content point that was under `from` (at `z0`, `pan0`) under `to` */
  function zoomTo(z: number, from: Pt, to: Pt, z0: number, pan0: Pt) {
    const C: Pt = [cw / 2, ch / 2];
    const p: Pt = [(from[0] - C[0] - pan0[0]) / z0 + C[0], (from[1] - C[1] - pan0[1]) / z0 + C[1]];
    zoom = z;
    pan = z === 1 ? [0, 0] : [to[0] - C[0] - z * (p[0] - C[0]), to[1] - C[1] - z * (p[1] - C[1])];
    paint();
  }

  function down(e: PointerEvent) {
    canvas!.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, local(e));
    if (pointers.size === 2) {
      live = null;
      if (cropDrag) {
        doc = cropDrag.before;
        cropDrag = null;
      }
      if (tool !== 'crop') pinch = { ...two(), zoom, pan };
      paint();
      return;
    }
    if (pointers.size > 2 || spent) return;
    const p = local(e);
    if (tool === 'crop') {
      const g = grip(screenCrop(), p, aspect !== null);
      if (g) cropDrag = { grip: g, from: p, rect: doc.crop, before: doc };
    } else if (isDraw(tool)) {
      const s = scaleOf(toScreen());
      live = {
        tool,
        color,
        size: tool === 'blur' ? blurSize(turned.W, turned.H) : size / s,
        pts: [toImage(p)],
      };
    }
  }

  function move(e: PointerEvent) {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, local(e));
    if (pinch && pointers.size === 2) {
      const { dist, mid } = two();
      const z = Math.min(8, Math.max(1, pinch.zoom * (dist / pinch.dist)));
      zoomTo(z, pinch.mid, mid, pinch.zoom, pinch.pan);
      return;
    }
    const p = local(e);
    if (live) {
      const q = toImage(p);
      if (live.tool === 'pen') {
        const last = live.pts[live.pts.length - 1]!;
        if (Math.hypot(q[0] - last[0], q[1] - last[1]) * scaleOf(toScreen()) >= 1.5)
          live.pts.push(q);
      } else live.pts = [live.pts[0]!, q];
      paint();
    } else if (cropDrag) {
      const s = scaleOf(view());
      const d: Pt = [(p[0] - cropDrag.from[0]) / s, (p[1] - cropDrag.from[1]) / s];
      const { W, H } = turned;
      doc = { ...doc, crop: dragged(cropDrag.rect, cropDrag.grip, d, W, H, 48 / s, aspect) };
    }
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
      if (!tiny(op, scaleOf(toScreen()))) commit({ ...doc, ops: [...doc.ops, op] });
      paint();
    } else if (cropDrag) {
      const { before } = cropDrag;
      cropDrag = null;
      if (doc !== before) commit(doc, before);
      paint();
    }
  }

  function wheel(e: WheelEvent) {
    if (tool === 'crop') return;
    e.preventDefault();
    const p = local(e);
    zoomTo(Math.min(8, Math.max(1, zoom * Math.exp(-e.deltaY / 400))), p, p, zoom, pan);
  }

  let leave: (() => void) | null = null;
  let finished = false;
  function finish(blob: Blob | null | Promise<Blob | null>) {
    if (finished) return;
    finished = true;
    leave?.();
    done(blob);
  }

  /** Closes at once: the full-size picture is encoded after (lib/image-editor.svelte.ts). */
  function save() {
    if (!changed) return finish(null);
    let edited: Promise<Blob>;
    try {
      edited = render(image, doc, type);
    } catch (err) {
      edited = Promise.reject(err);
    }
    finish(edited);
  }

  function cancel() {
    if (changed) confirming = true;
    else finish(null);
  }

  /** Back (phones): closes, or asks first when there are edits, and then stays open for Back again */
  function backable() {
    leave = backEntry(() => {
      leave = null;
      if (finished) return;
      if (!changed) return finish(null);
      confirming = true;
      backable();
    });
  }

  onMount(() => {
    const bars = holdDarkBars();
    if (backCloses() || touchOnly()) backable();
    root?.focus();
    // Escape and ⌘Z are the editor's while it's open, not the details' or the app's Undo.
    const keys = (e: KeyboardEvent) => {
      const z = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z';
      if (e.key !== 'Escape' && !z) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === 'Escape') {
        if (confirming) confirming = false;
        else cancel();
      } else if (e.shiftKey) redo();
      else undo();
    };
    window.addEventListener('keydown', keys, true);
    return () => {
      window.removeEventListener('keydown', keys, true);
      cancelAnimationFrame(frame);
      bars();
      if (!finished) {
        finished = true;
        leave?.();
        done(null);
      }
    };
  });

  const round =
    'grid size-10 place-items-center rounded-full hover:bg-white/10 disabled:opacity-30';
  const tab = 'flex w-24 flex-col items-center gap-1 rounded-xl px-3 py-1.5 text-micro font-medium';
</script>

<div
  bind:this={root}
  class="fixed inset-0 z-(--z-editor) flex flex-col bg-zinc-950 pt-[env(safe-area-inset-top)] text-white outline-none select-none"
  role="dialog"
  aria-modal="true"
  aria-label={m.picture_edit()}
  tabindex="-1"
  data-testid="image-editor"
>
  <div class="flex h-14 shrink-0 items-center gap-1 px-2">
    <button type="button" class={round} aria-label={m.action_cancel()} onclick={cancel}
      ><X class="size-5" /></button
    >
    <div class="flex flex-1 justify-center gap-1">
      <button
        type="button"
        class={round}
        aria-label={m.action_undo()}
        disabled={!past.length}
        onclick={undo}><Undo2 class="size-5" /></button
      >
      <button
        type="button"
        class={round}
        aria-label={m.editor_redo()}
        disabled={!future.length}
        onclick={redo}><Redo2 class="size-5" /></button
      >
    </div>
    <button
      type="button"
      class="h-9 rounded-full bg-white px-4 text-sm font-semibold text-zinc-950"
      onclick={save}
      data-testid="image-editor-save">{m.action_save()}</button
    >
  </div>

  <div class="relative min-h-0 flex-1" bind:clientWidth={cw} bind:clientHeight={ch}>
    <canvas
      bind:this={canvas}
      class="absolute inset-0 size-full touch-none"
      style:cursor={tool === 'crop' ? 'move' : isDraw(tool) ? 'crosshair' : 'default'}
      aria-label={m.editor_canvas()}
      onpointerdown={down}
      onpointermove={move}
      onpointerup={up}
      onpointercancel={up}
      onwheel={wheel}
      data-testid="image-editor-canvas"
    ></canvas>
  </div>

  <div class="shrink-0 pb-[max(env(safe-area-inset-bottom),0.75rem)]">
    <!-- The tab's options -->
    <div class="flex h-12 items-center gap-1 overflow-x-auto px-3">
      {#if tool === 'crop'}
        {#each ASPECTS as [label, r] (r)}
          <button
            type="button"
            class={[
              'shrink-0 rounded-full px-3 py-1 text-xs font-medium',
              aspect === r ? 'bg-white text-zinc-950' : 'bg-white/10',
            ]}
            aria-pressed={aspect === r}
            onclick={() => setAspect(r)}>{label()}</button
          >
        {/each}
        <span class="flex-1"></span>
        {#if !full || doc.turns}
          <button
            type="button"
            class="shrink-0 rounded-full bg-white/10 px-3 py-1 text-xs font-medium"
            onclick={resetCrop}>{m.editor_reset()}</button
          >
        {/if}
        <button
          type="button"
          class="grid size-9 shrink-0 place-items-center rounded-full bg-white/10"
          aria-label={m.editor_rotate()}
          onclick={rotate}><RotateCcw class="size-4" /></button
        >
      {:else if isDraw(tool) && palette}
        <div class="flex w-full justify-center gap-1">
          {#each COLORS as [c, name] (c)}
            <button
              type="button"
              class={[
                'mx-0.5 size-6 shrink-0 rounded-full ring-offset-2 ring-offset-zinc-950',
                color === c ? 'ring-2 ring-white' : 'ring-1 ring-white/30',
              ]}
              style:background={c}
              aria-label={name()}
              aria-pressed={color === c}
              onclick={() => {
                color = c;
                palette = false;
              }}
            ></button>
          {/each}
        </div>
      {:else if isDraw(tool)}
        {#each DRAW_TOOLS as [t, label, Icon] (t)}
          <button
            type="button"
            class={[
              'grid size-8 shrink-0 place-items-center rounded-full',
              tool === t ? 'bg-white text-zinc-950' : 'bg-white/10',
            ]}
            aria-label={label()}
            aria-pressed={tool === t}
            onclick={() => choose(t)}><Icon class="size-4" /></button
          >
        {/each}
        <span class="mx-1 h-6 w-px shrink-0 bg-white/20"></span>
        {#if tool === 'blur'}
          <span class="truncate text-xs text-white/60">{m.editor_blur_hint()}</span>
        {:else}
          <button
            type="button"
            class="mx-0.5 size-6 shrink-0 rounded-full ring-2 ring-white/60 ring-offset-2 ring-offset-zinc-950"
            style:background={color}
            aria-label={m.editor_colour()}
            onclick={() => (palette = true)}
          ></button>
          <button
            type="button"
            class="grid size-8 shrink-0 place-items-center rounded-full bg-white/10"
            aria-label={m.editor_width()}
            onclick={() => (size = SIZES[(SIZES.indexOf(size) + 1) % SIZES.length]!)}
          >
            <span
              class="rounded-full bg-white"
              style:width="{size + 2}px"
              style:height="{size + 2}px"
            ></span>
          </button>
        {/if}
      {/if}
    </div>

    <div class="flex justify-center gap-2 px-3 pt-1">
      <button
        type="button"
        class={[tab, tool === 'crop' ? 'bg-white/15' : 'text-white/70']}
        aria-pressed={tool === 'crop'}
        onclick={() => choose('crop')}><Crop class="size-5" />{m.editor_crop()}</button
      >
      <button
        type="button"
        class={[tab, isDraw(tool) ? 'bg-white/15' : 'text-white/70']}
        aria-pressed={isDraw(tool)}
        onclick={() => choose(drawTool)}><Pencil class="size-5" />{m.editor_draw()}</button
      >
    </div>
  </div>

  {#if confirming}
    <div class="absolute inset-0 z-10 grid place-items-center bg-scrim p-6">
      <div
        class="w-full max-w-xs rounded-surface bg-zinc-900 p-4 text-sm"
        role="alertdialog"
        aria-label={m.editor_discard_title()}
      >
        <p class="font-semibold">{m.editor_discard_title()}</p>
        <div class="mt-4 flex justify-end gap-2">
          <button
            type="button"
            class="rounded-full px-3 py-1.5 hover:bg-white/10"
            onclick={() => (confirming = false)}>{m.editor_keep()}</button
          >
          <button
            type="button"
            class="rounded-full bg-red-500 px-3 py-1.5 font-semibold"
            onclick={() => finish(null)}>{m.editor_discard()}</button
          >
        </div>
      </div>
    </div>
  {/if}
</div>

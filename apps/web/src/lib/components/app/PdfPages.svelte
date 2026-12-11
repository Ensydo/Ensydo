<script lang="ts">
  import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
  import { onDestroy } from 'svelte';
  import { openPdf } from '#lib/pdf.js';

  /**
   * A PDF's pages, one below the other, fitted to the width (at most a sheet of paper's reading
   * width on big screens), for FileViewer. Only the pages near the screen are drawn, and those
   * scrolled far away let go of their canvas again, so a long PDF doesn't fill the memory.
   * `zoom` (1 = fitted) follows pinching, Ctrl + wheel and the viewer's buttons; while it changes
   * the drawn pages are only stretched, and drawn again sharp once it rests.
   */
  let {
    blob,
    zoom = $bindable(1),
    onpage,
    onopen,
    onerror,
  }: {
    blob: Blob;
    zoom?: number;
    /** The page now in the middle of the screen (1-based) */
    onpage: (page: number) => void;
    /** Opened: it has this many pages */
    onopen: (pages: number) => void;
    onerror: () => void;
  } = $props();

  const MIN_ZOOM = 0.5;
  const MAX_ZOOM = 5;
  const GAP = 12;
  /** A canvas has at most this many pixels: Android's WebView fails on bigger ones. */
  const MAX_PIXELS = 16_000_000;

  let doc: PDFDocumentProxy | null = null;
  /** Page sizes at scale 1, in CSS pixels (the first page's for those not read yet) */
  let sizes = $state<{ width: number; height: number }[]>([]);
  let scroller = $state<HTMLDivElement>();
  let width = $state(0);
  /** Pages near the screen (0-based) */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- read by `draw`, not by markup
  const near = new Set<number>();
  const canvases: HTMLCanvasElement[] = [];
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not shown
  const proxies = new Map<number, Promise<PDFPageProxy>>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not shown
  const tasks = new Map<number, RenderTask>();
  /** The scale each page was last drawn at */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not shown
  const drawn = new Map<number, number>();
  let destroyed = false;

  /** The fitted scale: page 1 as wide as the screen, up to a reading width */
  const fit = $derived(sizes[0] ? Math.min(width - 16, 900) / sizes[0].width : 1);
  const scale = $derived(Math.max(0.05, fit * zoom));

  void (async () => {
    try {
      const d = await openPdf(new Uint8Array(await blob.arrayBuffer()));
      if (destroyed) return void d.loadingTask.destroy();
      doc = d;
      const first = await pageProxy(0);
      const size = first.getViewport({ scale: 1 });
      sizes = Array.from({ length: d.numPages }, () => ({
        width: size.width,
        height: size.height,
      }));
      onopen(d.numPages);
    } catch {
      if (!destroyed) onerror();
    }
  })();

  function pageProxy(i: number) {
    let p = proxies.get(i);
    if (!p) {
      p = doc!.getPage(i + 1);
      proxies.set(i, p);
    }
    return p;
  }

  async function draw(i: number) {
    const s = scale;
    if (!doc || drawn.get(i) === s) return;
    const canvas = canvases[i];
    if (!canvas) return;
    tasks.get(i)?.cancel();
    const p = await pageProxy(i);
    const size = p.getViewport({ scale: 1 });
    if (sizes[i]?.width !== size.width || sizes[i]?.height !== size.height)
      sizes[i] = { width: size.width, height: size.height };
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const px = Math.min(dpr, Math.sqrt(MAX_PIXELS / (size.width * size.height * s * s)));
    const viewport = p.getViewport({ scale: s * px });
    // Drawn off screen first, so the old picture stays until the new one is there.
    const next = document.createElement('canvas');
    next.width = Math.floor(viewport.width);
    next.height = Math.floor(viewport.height);
    const task = p.render({ canvas: next, viewport });
    tasks.set(i, task);
    try {
      await task.promise;
    } catch {
      return; // cancelled: a newer one is on its way
    } finally {
      if (tasks.get(i) === task) tasks.delete(i);
    }
    if (destroyed || !near.has(i) || canvases[i] !== canvas) return;
    canvas.width = next.width;
    canvas.height = next.height;
    canvas.getContext('2d')?.drawImage(next, 0, 0);
    next.width = next.height = 0;
    drawn.set(i, s);
  }

  /** Lets go of a page scrolled far away. */
  function release(i: number) {
    tasks.get(i)?.cancel();
    const canvas = canvases[i];
    if (canvas) canvas.width = canvas.height = 0;
    drawn.delete(i);
  }

  // Draw the pages near the screen, again once the zoom rests.
  let settle: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    void scale;
    clearTimeout(settle);
    settle = setTimeout(() => near.forEach((i) => void draw(i)), 150);
    return () => clearTimeout(settle);
  });

  /** Watches which pages are near the screen. */
  function watch(node: HTMLElement, i: number) {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          near.add(i);
          void draw(i);
        } else {
          near.delete(i);
          release(i);
        }
      },
      { root: node.closest('[data-testid="pdf-pages"]'), rootMargin: '100% 0px' },
    );
    observer.observe(node);
    return { destroy: () => observer.disconnect() };
  }

  /** The page in the middle of the screen */
  function track() {
    if (!scroller) return;
    const middle = scroller.scrollTop + scroller.clientHeight / 2;
    let top = GAP;
    for (let i = 0; i < sizes.length; i++) {
      top += sizes[i]!.height * scale + GAP;
      if (top > middle) return onpage(i + 1);
    }
    onpage(sizes.length);
  }

  /** Zooms to `next`, keeping the point at (x, y) of the scroller where it is. */
  function zoomTo(next: number, x: number, y: number) {
    if (!scroller) return;
    const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
    const ratio = clamped / zoom;
    if (ratio === 1) return;
    const left = (scroller.scrollLeft + x) * ratio - x;
    const top = (scroller.scrollTop + y) * ratio - y;
    zoom = clamped;
    requestAnimationFrame(() => scroller?.scrollTo({ left, top }));
  }

  /** Zooms around the middle of the screen (the viewer's buttons). */
  export function zoomBy(factor: number) {
    if (scroller) zoomTo(zoom * factor, scroller.clientWidth / 2, scroller.clientHeight / 2);
  }

  function wheel(e: WheelEvent) {
    if (!e.ctrlKey || !scroller) return;
    e.preventDefault();
    const r = scroller.getBoundingClientRect();
    zoomTo(zoom * Math.exp(-e.deltaY / 300), e.clientX - r.left, e.clientY - r.top);
  }

  // Pinching with two fingers (the page itself doesn't zoom: `touch-action`).
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not shown
  const touches = new Map<number, { x: number; y: number }>();
  let pinch: { distance: number; zoom: number } | null = null;
  const spread = () => {
    const [a, b] = [...touches.values()];
    return {
      distance: Math.hypot(a!.x - b!.x, a!.y - b!.y),
      x: (a!.x + b!.x) / 2,
      y: (a!.y + b!.y) / 2,
    };
  };
  function down(e: PointerEvent) {
    if (e.pointerType !== 'touch') return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2) pinch = { distance: spread().distance, zoom };
  }
  function move(e: PointerEvent) {
    if (!touches.has(e.pointerId)) return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!pinch || touches.size !== 2 || !scroller) return;
    const s = spread();
    const r = scroller.getBoundingClientRect();
    zoomTo((pinch.zoom * s.distance) / pinch.distance, s.x - r.left, s.y - r.top);
  }
  function up(e: PointerEvent) {
    touches.delete(e.pointerId);
    if (touches.size < 2) pinch = null;
  }

  onDestroy(() => {
    destroyed = true;
    clearTimeout(settle);
    for (const t of tasks.values()) t.cancel();
    for (let i = 0; i < canvases.length; i++) release(i);
    void doc?.loadingTask.destroy();
  });
</script>

<!-- Pinching zooms; the pages are only pictures, for screen readers too. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  bind:this={scroller}
  bind:clientWidth={width}
  class="size-full touch-pan-x touch-pan-y overflow-auto overscroll-contain"
  style:padding="{GAP}px 0"
  onscroll={track}
  onwheel={wheel}
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  data-testid="pdf-pages"
>
  <div class="mx-auto flex w-max min-w-full flex-col items-center px-2" style:gap="{GAP}px">
    {#each sizes as size, i (i)}
      <div
        class="relative shrink-0 bg-white shadow-md"
        style:width="{size.width * scale}px"
        style:height="{size.height * scale}px"
        use:watch={i}
        data-testid="pdf-page"
      >
        <canvas bind:this={canvases[i]} class="absolute inset-0 size-full" width="0" height="0"
        ></canvas>
      </div>
    {/each}
  </div>
</div>

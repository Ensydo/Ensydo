<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import type PhotoSwipe from 'photoswipe';
  import { openViewer, type ViewerItem } from '#lib/viewer.js';

  /**
   * The pictures' viewer's look (bekZmSxz): the real viewer full screen on made-up
   * pictures, with a small panel over it to tune its buttons live: icon sizes and strokes, the
   * bottom row's names under the icons, spacing, and where the picture sits. The recommended
   * values are the viewer.css defaults; the panel sets the same custom properties on <html>.
   */

  interface Knob {
    key: string;
    label: string;
    min: number;
    max: number;
    step: number;
    unit: string;
    /** Recommended: viewer.css's default */
    rec: number;
    group: 'top' | 'row';
  }

  const KNOBS: Knob[] = [
    {
      key: 'viewer-icon',
      label: 'Icon size',
      min: 14,
      max: 32,
      step: 1,
      unit: 'px',
      rec: 20,
      group: 'top',
    },
    {
      key: 'viewer-stroke',
      label: 'Stroke',
      min: 1,
      max: 2.5,
      step: 0.25,
      unit: '',
      rec: 1.75,
      group: 'top',
    },
    {
      key: 'viewer-hit',
      label: 'Button size',
      min: 32,
      max: 56,
      step: 2,
      unit: 'px',
      rec: 44,
      group: 'top',
    },
    {
      key: 'viewer-bar-pad',
      label: 'Bar padding',
      min: 0,
      max: 16,
      step: 1,
      unit: 'px',
      rec: 6,
      group: 'top',
    },
    {
      key: 'viewer-counter',
      label: 'Counter text',
      min: 11,
      max: 16,
      step: 0.5,
      unit: 'px',
      rec: 13,
      group: 'top',
    },
    {
      key: 'viewer-action-icon',
      label: 'Icon size',
      min: 16,
      max: 32,
      step: 1,
      unit: 'px',
      rec: 22,
      group: 'row',
    },
    {
      key: 'viewer-action-stroke',
      label: 'Stroke',
      min: 1,
      max: 2.5,
      step: 0.25,
      unit: '',
      rec: 1.75,
      group: 'row',
    },
    {
      key: 'viewer-label',
      label: 'Name size',
      min: 9,
      max: 15,
      step: 0.5,
      unit: 'px',
      rec: 11,
      group: 'row',
    },
    {
      key: 'viewer-label-weight',
      label: 'Name weight',
      min: 400,
      max: 700,
      step: 100,
      unit: '',
      rec: 500,
      group: 'row',
    },
    {
      key: 'viewer-label-gap',
      label: 'Icon to name',
      min: 0,
      max: 10,
      step: 1,
      unit: 'px',
      rec: 4,
      group: 'row',
    },
    {
      key: 'viewer-action-width',
      label: 'Button width',
      min: 44,
      max: 96,
      step: 2,
      unit: 'px',
      rec: 64,
      group: 'row',
    },
    {
      key: 'viewer-action-pad',
      label: 'Button padding',
      min: 0,
      max: 14,
      step: 1,
      unit: 'px',
      rec: 6,
      group: 'row',
    },
    {
      key: 'viewer-row-pad',
      label: 'Row top',
      min: 0,
      max: 20,
      step: 1,
      unit: 'px',
      rec: 8,
      group: 'row',
    },
    {
      key: 'viewer-row-pad-bottom',
      label: 'Row bottom',
      min: 0,
      max: 28,
      step: 1,
      unit: 'px',
      rec: 12,
      group: 'row',
    },
  ];
  const recommended = () => Object.fromEntries(KNOBS.map((k) => [k.key, k.rec]));
  const KEY = 'viewer-look-lab';

  type Centre = 'screen' | 'row';
  type Layout = 'touch' | 'mouse';
  interface Look {
    values: Record<string, number>;
    labels: boolean;
    centre: Centre;
  }

  function load(): Look {
    try {
      const l = JSON.parse(localStorage.getItem(KEY) ?? '') as Look;
      return {
        values: { ...recommended(), ...l.values },
        labels: l.labels ?? true,
        centre: l.centre ?? 'screen',
      };
    } catch {
      return { values: recommended(), labels: true, centre: 'screen' };
    }
  }

  const root = document.documentElement;
  /** The app's pointer mode before the lab's Layout changed it: back on leaving */
  const startPointer = root.dataset.pointer;
  let look = $state<Look>(load());
  let layout = $state<Layout>(
    root.dataset.pointer === 'touch' || innerWidth < 768 ? 'touch' : 'mouse',
  );
  let open = $state(true);
  let copied = $state(false);
  let pictures = $state<ViewerItem[]>([]);
  let viewer: PhotoSwipe | null = null;
  let viewing = $state(false);

  const changed = $derived(
    KNOBS.filter((k) => look.values[k.key] !== k.rec).length +
      (look.labels ? 0 : 1) +
      (look.centre === 'screen' ? 0 : 1),
  );

  /** Made-up photos: a landscape, a tall one and a light one (icons on white) */
  async function paint(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    draw(c.getContext('2d')!);
    const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/jpeg', 0.9));
    return URL.createObjectURL(blob);
  }
  async function makePictures() {
    const land = await paint(1600, 1200, (g) => {
      const sky = g.createLinearGradient(0, 0, 0, 1200);
      sky.addColorStop(0, '#6fa6d6');
      sky.addColorStop(0.6, '#f2c58a');
      g.fillStyle = sky;
      g.fillRect(0, 0, 1600, 1200);
      g.fillStyle = '#3d5b45';
      g.beginPath();
      g.moveTo(0, 900);
      g.quadraticCurveTo(500, 650, 900, 860);
      g.quadraticCurveTo(1300, 1000, 1600, 780);
      g.lineTo(1600, 1200);
      g.lineTo(0, 1200);
      g.fill();
      g.fillStyle = '#fff3d6';
      g.beginPath();
      g.arc(1150, 420, 90, 0, 7);
      g.fill();
    });
    const tall = await paint(1080, 1920, (g) => {
      const bg = g.createLinearGradient(0, 0, 1080, 1920);
      bg.addColorStop(0, '#2b2f3a');
      bg.addColorStop(1, '#8a5a44');
      g.fillStyle = bg;
      g.fillRect(0, 0, 1080, 1920);
      g.fillStyle = '#d9a066';
      g.fillRect(240, 520, 600, 900);
      g.fillStyle = '#f4e6d0';
      g.fillRect(300, 600, 480, 300);
    });
    const light = await paint(1240, 1754, (g) => {
      g.fillStyle = '#fbfbf8';
      g.fillRect(0, 0, 1240, 1754);
      g.fillStyle = '#c9c9c4';
      for (let y = 180; y < 1600; y += 70) g.fillRect(120, y, y % 280 === 180 ? 600 : 1000, 18);
    });
    /** A phone screenshot: a bar, rows, a bottom bar */
    const shot = (h: number) =>
      paint(1080, h, (g) => {
        g.fillStyle = '#f6f5f2';
        g.fillRect(0, 0, 1080, h);
        g.fillStyle = '#2f6f5e';
        g.fillRect(0, 0, 1080, 220);
        for (let y = 280; y < h - 260; y += 150) {
          g.fillStyle = '#d8d6d0';
          g.fillRect(60, y, 60, 60);
          g.fillRect(160, y + 10, ((y * 7) % 500) + 300, 36);
        }
        g.fillStyle = '#e6e4de';
        g.fillRect(0, h - 200, 1080, 200);
      });
    const phoneShot = await shot(2400);
    const longShot = await shot(4200);
    pictures = [
      { src: phoneShot, width: 1080, height: 2400, alt: 'Screenshot.png', editable: true },
      { src: longShot, width: 1080, height: 4200, alt: 'Long screenshot.png', editable: true },
      { src: land, width: 1600, height: 1200, alt: 'Sunset.jpg', editable: true },
      { src: tall, width: 1080, height: 1920, alt: 'Shelf.jpg', editable: true },
      { src: light, width: 1240, height: 1754, alt: 'Receipt.jpg', editable: true },
    ];
  }

  function apply() {
    for (const k of KNOBS) root.style.setProperty(`--${k.key}`, `${look.values[k.key]}${k.unit}`);
    root.style.setProperty('--viewer-labels', look.labels ? 'block' : 'none');
    localStorage.setItem(KEY, JSON.stringify(look));
    // (The picture's room follows the row's height and the centring.)
    requestAnimationFrame(() => viewer?.updateSize(true));
  }

  async function show(index = 0) {
    viewer?.destroy();
    // (The viewer picks its layout as it opens: the bottom row on a touch screen.)
    root.dataset.pointer = layout;
    dispatchEvent(new Event('ensydo:pointer'));
    const noop = () => {};
    viewing = true;
    viewer = await openViewer(
      pictures,
      index,
      {
        onshare: noop,
        onedit: () => setTimeout(() => show(index), 300),
        ondownload: noop,
        onremove: () => setTimeout(() => show(index), 300),
        // (Else PhotoSwipe takes the focus back from the panel's sliders.)
      },
      {
        trapFocus: false,
        returnFocus: false,
        // "Between the bars": room kept for the top bar and the row (a tall picture stays clear of
        // the buttons, smaller), to compare with the full screen
        ...(look.centre === 'row' && layout === 'touch'
          ? {
              paddingFn: () => {
                const h = document.querySelector<HTMLElement>('.pswp__actions')?.offsetHeight ?? 70;
                return { top: h, bottom: h, left: 0, right: 0 };
              },
            }
          : {}),
      },
    );
    viewer.on('destroy', () => {
      viewer = null;
      viewing = false;
    });
  }

  $effect(() => {
    void JSON.stringify(look);
    apply();
  });

  function reset() {
    look = { values: recommended(), labels: true, centre: 'screen' };
  }
  async function copy() {
    const text = JSON.stringify({
      ...Object.fromEntries(KNOBS.map((k) => [k.key, `${look.values[k.key]}${k.unit}`])),
      labels: look.labels,
      centre: look.centre,
    });
    await navigator.clipboard.writeText(text);
    copied = true;
    setTimeout(() => (copied = false), 1500);
  }

  onMount(async () => {
    await makePictures();
    await show(0);
  });
  onDestroy(() => {
    viewer?.destroy();
    for (const k of KNOBS) root.style.removeProperty(`--${k.key}`);
    root.style.removeProperty('--viewer-labels');
    if (startPointer) root.dataset.pointer = startPointer;
    dispatchEvent(new Event('ensydo:pointer'));
    for (const p of pictures) URL.revokeObjectURL(p.src);
  });
</script>

<svelte:head><title>Viewer look</title></svelte:head>

<main class="bg-background text-foreground min-h-dvh p-6">
  <h1 class="text-lg font-semibold">Viewer look</h1>
  <p class="text-muted-foreground mt-1 max-w-prose text-sm">
    The pictures' viewer with a panel to tune its buttons. Recommended values are preset.
  </p>
  {#if !viewing}
    <div class="mt-4 flex flex-wrap gap-2">
      {#each pictures as p, i (p.src)}
        <button
          type="button"
          class="border-border hover:bg-accent rounded-md border px-3 py-2 text-sm"
          onclick={() => show(i)}>Open {p.alt}</button
        >
      {/each}
    </div>
  {/if}
</main>

<!-- Over the viewer (PhotoSwipe's z-index is 100000) -->
<div class="tuner" class:closed={!open} data-testid="viewer-look-tuner">
  <div class="head">
    <button type="button" class="pill" onclick={() => (open = !open)}>
      {open ? 'Hide' : 'Tune'}{changed ? ` · ${changed} changed` : ''}
    </button>
    {#if open}
      <button type="button" class="pill" onclick={reset}>Recommended</button>
      <button type="button" class="pill" onclick={copy}>{copied ? 'Copied' : 'Copy'}</button>
    {/if}
  </div>
  {#if open}
    <div class="body">
      <div class="seg">
        <span>Layout</span>
        {#each [['touch', 'Phone'], ['mouse', 'Mouse']] as [v, l] (v)}
          <button
            type="button"
            class:on={layout === v}
            onclick={() => {
              layout = v as Layout;
              void show(viewer?.currIndex ?? 0);
            }}>{l}</button
          >
        {/each}
      </div>
      <div class="seg">
        <span>Tall pictures</span>
        {#each [['screen', 'Full screen'], ['row', 'Between bars']] as [v, l] (v)}
          <button
            type="button"
            class:on={look.centre === v}
            onclick={() => {
              look.centre = v as Centre;
              void show(viewer?.currIndex ?? 0);
            }}>{l}</button
          >
        {/each}
      </div>
      <div class="seg">
        <span>Names under icons</span>
        {#each [[true, 'On'], [false, 'Off']] as [v, l] (l)}
          <button
            type="button"
            class:on={look.labels === v}
            onclick={() => (look.labels = v as boolean)}>{l}</button
          >
        {/each}
      </div>
      {#each [['top', 'Top bar (close, zoom)'], ['row', 'Bottom row (phone)']] as [g, title] (g)}
        <h2>{title}</h2>
        {#each KNOBS.filter((k) => k.group === g) as k (k.key)}
          <label class="knob">
            <span class="name">{k.label}</span>
            <input
              type="range"
              min={k.min}
              max={k.max}
              step={k.step}
              bind:value={look.values[k.key]}
            />
            <span class="val" class:rec={look.values[k.key] === k.rec}
              >{look.values[k.key]}{k.unit}</span
            >
          </label>
        {/each}
      {/each}
      <p class="hint">Bold value = recommended. Tap the picture to hide the buttons.</p>
    </div>
  {/if}
</div>

<style>
  .tuner {
    position: fixed;
    z-index: 100001;
    top: calc(env(safe-area-inset-top) + 64px);
    inset-inline: 8px;
    max-height: 44dvh;
    display: flex;
    flex-direction: column;
    border-radius: 14px;
    background: rgb(24 24 27 / 0.94);
    color: #f4f4f5;
    font-size: 13px;
    box-shadow: 0 6px 24px rgb(0 0 0 / 0.4);
  }
  .tuner.closed {
    inset-inline: auto 8px;
    background: transparent;
    box-shadow: none;
  }
  @media (min-width: 768px) {
    .tuner {
      inset-inline: auto 16px;
      width: 320px;
      max-height: calc(100dvh - 140px);
    }
  }
  .head {
    display: flex;
    gap: 6px;
    padding: 8px;
    justify-content: flex-end;
  }
  .pill {
    border-radius: 999px;
    background: rgb(63 63 70);
    padding: 4px 12px;
    font-size: 12px;
    font-weight: 500;
  }
  .body {
    overflow-y: auto;
    padding: 0 12px 12px;
  }
  h2 {
    margin: 12px 0 4px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: #a1a1aa;
  }
  .knob {
    display: grid;
    grid-template-columns: 7.5rem 1fr 3.5rem;
    align-items: center;
    gap: 8px;
    min-height: 32px;
  }
  .knob input {
    width: 100%;
    accent-color: #e4e4e7;
  }
  .val {
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: #a1a1aa;
  }
  .val.rec {
    color: #fff;
    font-weight: 600;
  }
  .seg {
    display: flex;
    align-items: center;
    gap: 4px;
    margin-top: 6px;
  }
  .seg span {
    flex: 1;
  }
  .seg button {
    border-radius: 8px;
    padding: 4px 10px;
    font-size: 12px;
    background: rgb(39 39 42);
  }
  .seg button.on {
    background: #f4f4f5;
    color: #18181b;
    font-weight: 600;
  }
  .hint {
    margin-top: 10px;
    font-size: 11px;
    color: #a1a1aa;
  }
</style>

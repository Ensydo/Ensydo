<script lang="ts">
  import Pencil from '@lucide/svelte/icons/pencil';
  import { onMount, untrack } from 'svelte';
  import { diagramPicture, drawDiagram, drawnNow, type Drawn } from '#lib/diagram-render.js';
  import { knownSize } from '#lib/diagram-source.js';
  import { m } from '#lib/i18n.js';
  import { openViewer } from '#lib/viewer.js';

  /**
   * A ```mermaid block drawn as its diagram (Wg6OcCgl; 1a 2 fit).
   * Shrunk to the width it has (never drawn larger than its own size); a tap or click shows it
   * full size in the pictures' viewer (pinch, wheel, drag). `onedit`: a small Edit button in its
   * corner (always there on touch, on hover with a mouse; placed in the block around it). `preview`: under its code while it's
   * edited, redrawn a moment after typing stops.
   *
   * Drawn once it's (nearly) in view, in the theme where it sits, again when the theme changes.
   * Its place is kept from the first frame: the size it had when last drawn (diagram-source.ts
   * remembers it), else a guess from its lines; while a new version draws, the last one stays.
   */
  let {
    source,
    onedit,
    preview = false,
  }: {
    source: string;
    onedit?: () => void;
    preview?: boolean;
  } = $props();

  let host = $state<HTMLElement | null>(null);
  let seen = $state(false);
  /** Bumped when the page's theme changes */
  let theme = $state(0);
  let drawn = $state<Drawn | null>(null);

  onMount(() => {
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        seen = true;
        io.disconnect();
      },
      { rootMargin: '200px' },
    );
    if (host) io.observe(host);
    const themes = new MutationObserver(() => theme++);
    themes.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => {
      io.disconnect();
      themes.disconnect();
    };
  });

  $effect(() => {
    const text = source;
    void theme;
    const el = host;
    if (!el) return;
    // Done already (shown before, or by the stand-in before the editor came): at once.
    const now = drawnNow(text, el);
    if (now) {
      drawn = now;
      return;
    }
    if (!seen) return;
    let gone = false;
    // While typing, the preview follows a moment later.
    const timer = setTimeout(
      () =>
        void drawDiagram(text, el).then((next) => {
          if (!gone) drawn = next;
        }),
      untrack(() => drawn) ? 250 : 0,
    );
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  });

  const svg = $derived(drawn && 'svg' in drawn ? drawn : null);
  /** The box it takes before it's drawn */
  const size = $derived(svg ?? knownSize(source));
  const guess = $derived(Math.min(420, 60 + source.split('\n').length * 26));

  async function expand() {
    if (!svg || !host) return;
    const picture = diagramPicture(svg, host);
    const pswp = await openViewer([{ ...picture, alt: m.diagram() }], 0, {});
    pswp.on('destroy', () => URL.revokeObjectURL(picture.src));
  }
</script>

<div
  bind:this={host}
  class="diagram-view"
  data-testid="diagram"
  data-state={svg ? 'drawn' : drawn ? 'error' : 'drawing'}
>
  {#if svg}
    <button
      type="button"
      class="diagram-fit mx-auto block w-full cursor-zoom-in"
      style:max-width="{svg.width}px"
      style:aspect-ratio="{svg.width} / {svg.height}"
      aria-label={m.diagram_full_size()}
      onclick={expand}
    >
      <!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitised in diagram-render.ts -->
      {@html svg.svg}
    </button>
  {:else if drawn && 'error' in drawn}
    <p class="text-muted-foreground py-1 text-xs" data-testid="diagram-error">
      {drawn.offline ? m.diagram_offline() : m.diagram_error()}
    </p>
    {#if !preview}
      <pre class="diagram-code"><code>{source}</code></pre>
    {/if}
  {:else}
    <div
      class="bg-muted/60 mx-auto w-full animate-pulse rounded-md"
      style:max-width={size ? `${size.width}px` : null}
      style:aspect-ratio={size ? `${size.width} / ${size.height}` : null}
      style:height={size ? null : `${guess}px`}
    ></div>
  {/if}
  {#if onedit}
    <button
      type="button"
      class="diagram-edit bg-background text-muted-foreground hover:text-foreground absolute top-2 right-2 flex h-7 items-center gap-1 rounded-md border px-2 text-xs"
      aria-label={m.diagram_edit_label()}
      onclick={onedit}><Pencil class="size-3.5" />{m.diagram_edit()}</button
    >
  {/if}
</div>

<style>
  .diagram-fit :global(svg) {
    display: block;
    width: 100%;
    height: auto;
    max-width: 100% !important;
  }
  /* Touch: the Edit button is always there; a mouse sees it on hover (or with focus in it). */
  :global(html[data-pointer='mouse'] .diagram-block:not(:hover):not(:focus-within)) .diagram-edit {
    opacity: 0;
  }
</style>

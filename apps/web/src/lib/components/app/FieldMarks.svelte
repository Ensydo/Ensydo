<script lang="ts">
  import type { Span } from '#lib/quickadd.js';
  import { tip } from '#lib/tip.js';
  import { cn } from '#lib/utils.js';

  /**
   * Marks words in a field (in quick add, the ones that set the date), drawn behind it: the same
   * text, invisible, with the marked words on a tint (a "{…}" deadline on the deadline's red). Sits in the field's place (a grid cell or
   * absolutely), with the same font, size and wrapping as the field; `scrollLeft` follows a
   * one-line input that scrolled sideways. With `onpick`, it lies over the field and the marked
   * words take clicks and taps (the field keeps focus); the rest goes through to the field.
   */
  let {
    value,
    spans,
    scrollLeft = 0,
    onpick,
    pickLabel,
    pickKeys,
    class: className,
  }: {
    value: string;
    /** [start, end) in `value`, in order, not overlapping */
    spans: Span[];
    scrollLeft?: number;
    /** A marked word was clicked */
    onpick?: (span: Span) => void;
    /** The marked words' tooltip, and its shortcut */
    pickLabel?: string;
    pickKeys?: string[];
    class?: string;
  } = $props();

  const parts = $derived.by(() => {
    const out: { text: string; span: Span | null }[] = [];
    let at = 0;
    for (const span of spans) {
      const [start, end] = span;
      if (start < at || end > value.length) continue;
      if (start > at) out.push({ text: value.slice(at, start), span: null });
      out.push({ text: value.slice(start, end), span });
      at = end;
    }
    if (at < value.length) out.push({ text: value.slice(at), span: null });
    return out;
  });
</script>

{#if spans.length}
  <div
    class={cn(
      // -m-0.5 p-0.5: the marks' 2 px halo isn't cut off at the edges (the text stays put).
      'pointer-events-none -m-0.5 overflow-hidden p-0.5 text-transparent select-none',
      className,
    )}
    aria-hidden="true"
    data-testid="field-marks"
  >
    <span
      class="inline-block"
      style:transform={scrollLeft ? `translateX(${-scrollLeft}px)` : undefined}
      >{#each parts as p, i (i)}{#if p.span}{@const span = p.span}<mark
            class={cn(
              'bg-state/12 text-transparent rounded-xs shadow-[0_0_0_2px_color-mix(in_oklab,var(--state)_12%,transparent)]',
              onpick &&
                'hover:bg-state/24 pointer-events-auto cursor-pointer hover:shadow-[0_0_0_2px_color-mix(in_oklab,var(--state)_24%,transparent)]',
              span[2] === 'deadline' &&
                'bg-destructive/15 shadow-[0_0_0_2px_color-mix(in_oklab,var(--destructive)_15%,transparent)]',
              span[2] === 'deadline' &&
                onpick &&
                'hover:bg-destructive/30 hover:shadow-[0_0_0_2px_color-mix(in_oklab,var(--destructive)_30%,transparent)]',
            )}
            {...onpick ? tip(pickLabel, pickKeys) : {}}
            data-mark={span[2] ?? 'date'}
            onpointerdown={onpick ? (e) => e.preventDefault() : undefined}
            onmousedown={onpick ? (e) => e.preventDefault() : undefined}
            onclick={onpick ? () => onpick(span) : undefined}>{p.text}</mark
          >{:else}{p.text}{/if}{/each}</span
    >
  </div>
{/if}

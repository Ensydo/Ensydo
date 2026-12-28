<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * A button on black, white in light and dark mode: the picture editor and the file viewer.
   * `icon`: a round one in a bar, `viewer` the file viewer's; `action`: the viewer's on touch, its
   * name under its icon; `tool` (`tool-lg`) and `choice`: a round icon and a small pill, filled
   * while `on`; `swatch`: a colour, `current` the one in use; `tab`: an icon over its name;
   * `solid`, `quiet`, `danger`, `outline`: words
   */
  type Look =
    | 'icon'
    | 'viewer'
    | 'action'
    | 'tool'
    | 'tool-lg'
    | 'choice'
    | 'swatch'
    | 'current'
    | 'tab'
    | 'solid'
    | 'quiet'
    | 'danger'
    | 'outline';
  let {
    look,
    on = false,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { look: Look; on?: boolean; children?: Snippet } = $props();

  const SWATCH = 'mx-0.5 size-6 shrink-0 rounded-full ring-offset-2 ring-offset-zinc-950';
  const ROUND = 'grid shrink-0 place-items-center rounded-full';
  const LOOKS: Record<Look, string> = {
    icon: 'grid size-10 place-items-center rounded-full hover:bg-white/10 disabled:opacity-30',
    // (Size, icon and stroke in lib/viewer.css, as the pictures' viewer's)
    viewer:
      'viewer-button flex shrink-0 items-center justify-center rounded-full opacity-85 hover:bg-white/10 hover:opacity-100 focus-ring-inset [--focus-color:white] disabled:pointer-events-none disabled:opacity-35',
    action: 'viewer-action',
    tool: `${ROUND} size-8`,
    'tool-lg': `${ROUND} size-9`,
    choice: 'shrink-0 rounded-full px-3 py-1 text-xs font-medium',
    swatch: SWATCH,
    current: `${SWATCH} ring-2 ring-white/60`,
    tab: 'flex w-24 flex-col items-center gap-1 rounded-xl px-3 py-1.5 text-micro font-medium',
    solid: 'h-9 rounded-full bg-white px-4 text-sm font-semibold text-zinc-950',
    quiet: 'rounded-full px-3 py-1.5 hover:bg-white/10',
    danger: 'rounded-full bg-red-500 px-3 py-1.5 font-semibold',
    outline: 'rounded-md border border-white/30 px-3 py-1.5 text-sm hover:bg-white/10',
  };
  /** The looks that change while `on`: [off, on] */
  const FILL: [string, string] = ['bg-white/10', 'bg-white text-zinc-950'];
  const STATES: Partial<Record<Look, [string, string]>> = {
    tool: FILL,
    'tool-lg': FILL,
    choice: FILL,
    swatch: ['ring-1 ring-white/30', 'ring-2 ring-white'],
    tab: ['text-white/70', 'bg-white/15'],
  };
</script>

<button type="button" class={cn(LOOKS[look], STATES[look]?.[on ? 1 : 0], className)} {...rest}>
  {@render children?.()}
</button>

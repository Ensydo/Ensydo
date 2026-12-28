<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * The buttons of what just happened. In the desktop's pill and the phone's: `ring`, Undo in the
   * time left (as wide as the call site says), `act` (`act-touch` on phones), a word that does more,
   * `show`, where it went. In the phone's card over the bar, as tall as the card (`--card-h`)
   * without its rim (`--rim`): `card`, `card-act`, `card-show`. (`show` and `card-show` take the
   * list's colour, or the `accent`'s)
   */
  type Look = 'ring' | 'act' | 'act-touch' | 'show' | 'card' | 'card-act' | 'card-show';
  let {
    look,
    accent = false,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { look: Look; accent?: boolean; children?: Snippet } = $props();

  const ROUND = 'relative flex shrink-0 items-center justify-center rounded-full';
  const TALL = 'h-[calc(var(--card-h)-2*var(--rim))]';
  const LOOKS: Record<Look, string> = {
    ring: ROUND,
    act: 'bg-selection text-foreground hover:bg-state/12 flex h-8 shrink-0 items-center rounded-full px-3 text-sm font-semibold transition-colors',
    'act-touch': 'text-primary-text flex h-12 shrink-0 items-center px-4 text-row font-semibold',
    show: 'flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-current/12 ps-2.5 pe-2 text-sm font-semibold transition-colors hover:bg-current/20',
    card: `${ROUND} ${TALL} w-[calc(var(--card-h)-2*var(--rim))] bg-[color-mix(in_oklab,var(--foreground)_5%,var(--island-bg,var(--popover)))] dark:bg-[color-mix(in_oklab,var(--foreground)_10%,var(--island-bg,var(--popover)))]`,
    'card-act': `${TALL} text-primary-text flex min-w-0 shrink items-center rounded-full px-[14px] text-row font-semibold`,
    'card-show': `${TALL} flex shrink-0 items-center gap-1 rounded-full bg-current/14 pr-[10px] pl-[14px]`,
  };
</script>

<button type="button" class={cn(LOOKS[look], accent && 'text-primary-text', className)} {...rest}>
  {@render children?.()}
</button>

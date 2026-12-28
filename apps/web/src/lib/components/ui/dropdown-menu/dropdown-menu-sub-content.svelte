<script lang="ts">
  import { preset } from '#lib/motion/runtime/transitions.js';
  import { presence } from '#lib/motion/runtime/presence.svelte.js';
  import { sideOf } from '../sideof.js';
  import { DropdownMenu as DropdownMenuPrimitive } from 'bits-ui';
  import { cn, type WithoutChildrenOrChild } from '#lib/utils.js';
  import DropdownMenuPortal from './dropdown-menu-portal.svelte';
  import type { ComponentProps } from 'svelte';

  let {
    ref = $bindable(null),
    round = false,
    class: className,
    align = 'start',
    alignOffset = -3,
    // Off the window's edge: its ring is drawn outside it (a long Move to reached the bottom).
    collisionPadding = 8,
    portalProps,
    children,
    ...restProps
  }: DropdownMenuPrimitive.SubContentProps & {
    /** As round as a card: the account's menu */
    round?: boolean;
    portalProps?: WithoutChildrenOrChild<ComponentProps<typeof DropdownMenuPortal>>;
  } = $props();

  // On the page while it leaves, live (presence, as the menu's own content): a Svelte outro paused
  // what's in it, so a submenu of this one kept its bits-ui layers (its Escape layer took the next
  // Escape) and, opened again before it had gone, its items still acted on the task the menu was
  // last for (More › Move to section moved that one: HIcb4dmy).
  const shown = presence();
</script>

<DropdownMenuPortal {...portalProps}>
  <DropdownMenuPrimitive.SubContent
    bind:ref
    data-slot="dropdown-menu-sub-content"
    {align}
    {alignOffset}
    {collisionPadding}
    class={cn(
      'ring-outline bg-popover text-popover-foreground min-w-[96px] rounded-xl p-1.5 shadow-lg ring-1 z-(--z-overlay) origin-(--bits-dropdown-menu-content-transform-origin) overflow-hidden',
      round && 'rounded-surface',
      className,
    )}
    {...restProps}
    forceMount
  >
    {#snippet child({ props, wrapperProps, open })}
      {#if shown.shown(open)}
        <div {...wrapperProps}>
          <div
            {...props}
            {@attach shown.motion(open, () => ({ preset: preset('pop', { side: sideOf(props) }) }))}
          >
            {@render children?.()}
          </div>
        </div>
      {/if}
    {/snippet}
  </DropdownMenuPrimitive.SubContent>
</DropdownMenuPortal>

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
    sideOffset = 4,
    align = 'start',
    portalProps,
    inkIcons = false,
    round = false,
    class: className,
    children,
    ...restProps
  }: DropdownMenuPrimitive.ContentProps & {
    /** Its icons in the words' colour, not grey */
    inkIcons?: boolean;
    /** As round as a card: the account's menu */
    round?: boolean;
    portalProps?: WithoutChildrenOrChild<ComponentProps<typeof DropdownMenuPortal>>;
  } = $props();

  const shown = presence();
</script>

<DropdownMenuPortal {...portalProps}>
  <DropdownMenuPrimitive.Content
    bind:ref
    data-slot="dropdown-menu-content"
    {sideOffset}
    {align}
    class={cn(
      'ring-outline bg-popover text-popover-foreground min-w-44 rounded-xl p-1.5 shadow-md ring-1 z-(--z-overlay) max-h-(--bits-dropdown-menu-content-available-height) w-(--bits-dropdown-menu-anchor-width) origin-(--bits-dropdown-menu-content-transform-origin) overflow-x-hidden overflow-y-auto data-closed:overflow-hidden',
      inkIcons && '[&_svg]:text-foreground',
      round && 'rounded-surface',
      className,
    )}
    {...restProps}
    forceMount
  >
    {#snippet child({ props, wrapperProps, open })}
      <!-- On the page while it leaves (presence: its submenus' layers go off at once) -->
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
  </DropdownMenuPrimitive.Content>
</DropdownMenuPortal>

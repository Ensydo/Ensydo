<script lang="ts">
  import { preset } from '#lib/motion/runtime/transitions.js';
  import { presence } from '#lib/motion/runtime/presence.svelte.js';
  import { sideOf } from '../sideof.js';
  import { ContextMenu as ContextMenuPrimitive } from 'bits-ui';
  import { cn, type WithoutChildrenOrChild } from '#lib/utils.js';
  import ContextMenuPortal from './context-menu-portal.svelte';
  import type { ComponentProps } from 'svelte';

  let {
    ref = $bindable(null),
    class: className,
    align = 'start',
    alignOffset = -3,
    portalProps,
    children,
    ...restProps
  }: ContextMenuPrimitive.SubContentProps & {
    portalProps?: WithoutChildrenOrChild<ComponentProps<typeof ContextMenuPortal>>;
  } = $props();

  // On the page while it leaves, live (presence, as the menu's own content): a Svelte outro paused
  // what's in it, so a submenu of this one kept its bits-ui layers (its Escape layer took the next
  // Escape) and, opened again before it had gone, its items still acted on the task the menu was
  // last for (More › Move to section moved that one: HIcb4dmy).
  const shown = presence();
</script>

<ContextMenuPortal {...portalProps}>
  <ContextMenuPrimitive.SubContent
    bind:ref
    data-slot="context-menu-sub-content"
    {align}
    {alignOffset}
    class={cn(
      'bg-popover text-popover-foreground min-w-44 rounded-surface p-1 shadow-lg ring-1 ring-outline z-(--z-overlay) origin-(--bits-context-menu-content-transform-origin) overflow-hidden',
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
  </ContextMenuPrimitive.SubContent>
</ContextMenuPortal>

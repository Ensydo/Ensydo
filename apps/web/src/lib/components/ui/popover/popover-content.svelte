<script lang="ts">
  import { motionIn, motionOut, preset } from '#lib/motion/runtime/transitions.js';
  import { sideOf } from '../sideof.js';
  import { Popover as PopoverPrimitive } from 'bits-ui';
  import { cn, type WithoutChildrenOrChild } from '#lib/utils.js';
  import { popoverMargin } from '#lib/popover-margin.js';
  import PopoverPortal from './popover-portal.svelte';
  import type { ComponentProps } from 'svelte';

  let {
    ref = $bindable(null),
    class: className,
    sideOffset = 4,
    align = 'center',
    collisionPadding = popoverMargin(),
    portalProps,
    fade = true,
    clear = false,
    children,
    ...restProps
  }: PopoverPrimitive.ContentProps & {
    portalProps?: WithoutChildrenOrChild<ComponentProps<typeof PopoverPortal>>;
    /**
     * false: it grows in without fading, and goes at once, as what's in it fades itself (a glass
     * surface: a parent below full opacity hides the page from its blur, rYurWYAp)
     */
    fade?: boolean;
    /** Only the place: what's in it draws the surface, the edge and the shadow */
    clear?: boolean;
  } = $props();
  const motion = (side: ReturnType<typeof sideOf>) => {
    const p = preset('pop', { side });
    return fade
      ? p
      : {
          ...p,
          away: { ...p.away, opacity: 1 },
          outAway: { ...p.away, opacity: 1, sx: 1, sy: 1, tx: 0, ty: 0 },
        };
  };
</script>

<PopoverPortal {...portalProps}>
  <PopoverPrimitive.Content
    bind:ref
    data-slot="popover-content"
    {sideOffset}
    {align}
    {collisionPadding}
    class={cn(
      'bg-popover text-popover-foreground ring-outline flex flex-col gap-2.5 rounded-lg p-2.5 text-sm shadow-md ring-1 z-(--z-overlay) w-72 max-h-(--bits-floating-available-height) overflow-y-auto origin-(--bits-popover-content-transform-origin) outline-hidden',
      clear && 'bg-transparent shadow-none ring-0',
      className,
    )}
    {...restProps}
    forceMount
  >
    {#snippet child({ props, wrapperProps, open })}
      {#if open}
        <div {...wrapperProps}>
          <div
            {...props}
            in:motionIn|global={{ preset: motion(sideOf(props)) }}
            out:motionOut={{ preset: motion(sideOf(props)) }}
          >
            {@render children?.()}
          </div>
        </div>
      {/if}
    {/snippet}
  </PopoverPrimitive.Content>
</PopoverPortal>

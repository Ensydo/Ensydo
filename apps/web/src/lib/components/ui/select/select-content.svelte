<script lang="ts">
  import { Select as SelectPrimitive } from 'bits-ui';
  import { cn, type WithoutChild } from '#lib/utils.js';
  import type { WithoutChildrenOrChild } from '#lib/utils.js';
  import SelectPortal from './select-portal.svelte';
  import SelectScrollDownButton from './select-scroll-down-button.svelte';
  import SelectScrollUpButton from './select-scroll-up-button.svelte';
  import { motionIn, motionOut, preset } from '#lib/motion/runtime/transitions.js';
  import { sideOf } from '../sideof.js';
  import type { ComponentProps } from 'svelte';

  let {
    ref = $bindable(null),
    class: className,
    sideOffset = 4,
    portalProps,
    children,
    preventScroll = true,
    ...restProps
  }: WithoutChild<SelectPrimitive.ContentProps> & {
    portalProps?: WithoutChildrenOrChild<ComponentProps<typeof SelectPortal>>;
  } = $props();
</script>

<SelectPortal {...portalProps}>
  <SelectPrimitive.Content
    bind:ref
    {sideOffset}
    {preventScroll}
    data-slot="select-content"
    class={cn(
      'bg-popover text-popover-foreground ring-outline min-w-44 rounded-xl p-1.5 shadow-md ring-1 relative z-(--z-overlay) max-h-(--bits-select-content-available-height) origin-(--bits-select-content-transform-origin) overflow-x-hidden overflow-y-auto',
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
            in:motionIn|global={{ preset: preset('pop', { side: sideOf(props) }) }}
            out:motionOut={{ preset: preset('pop', { side: sideOf(props) }) }}
          >
            <SelectScrollUpButton />
            <SelectPrimitive.Viewport
              class={cn(
                'h-(--bits-select-anchor-height) w-full min-w-(--bits-select-anchor-width) scroll-my-1',
              )}
            >
              {@render children?.()}
            </SelectPrimitive.Viewport>
            <SelectScrollDownButton />
          </div>
        </div>
      {/if}
    {/snippet}
  </SelectPrimitive.Content>
</SelectPortal>

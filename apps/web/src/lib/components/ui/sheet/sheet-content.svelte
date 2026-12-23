<script lang="ts" module>
  export type Side = 'top' | 'right' | 'bottom' | 'left';
</script>

<script lang="ts">
  import { Dialog as SheetPrimitive } from 'bits-ui';
  import { motionIn, motionOut, preset } from '#lib/motion/runtime/transitions.js';
  import XIcon from '@lucide/svelte/icons/x';
  import { Button } from '#lib/components/ui/button/index.js';
  import { cn, type WithoutChildrenOrChild } from '#lib/utils.js';
  import SheetOverlay from './sheet-overlay.svelte';
  import SheetPortal from './sheet-portal.svelte';
  import type { Snippet } from 'svelte';
  import type { ComponentProps } from 'svelte';

  let {
    ref = $bindable(null),
    class: className,
    side = 'right',
    showCloseButton = true,
    portalProps,
    children,
    ...restProps
  }: WithoutChildrenOrChild<SheetPrimitive.ContentProps> & {
    portalProps?: WithoutChildrenOrChild<ComponentProps<typeof SheetPortal>>;
    side?: Side;
    showCloseButton?: boolean;
    children: Snippet;
  } = $props();
</script>

<SheetPortal {...portalProps}>
  <!-- (The overlay takes the pointer. `pointer-events: none` on the body, bits-ui's default, had
       Chrome restyle every element of the page as it opened and closed: kqIAHkga.) -->
  <SheetOverlay />
  <SheetPrimitive.Content
    bind:ref
    preventBodyPointerEvents={false}
    data-slot="sheet-content"
    data-side={side}
    class={cn(
      'bg-popover text-popover-foreground fixed z-(--z-overlay) flex flex-col gap-4 bg-clip-padding text-sm shadow-lg data-[side=bottom]:inset-x-0 data-[side=bottom]:bottom-0 data-[side=bottom]:h-auto data-[side=bottom]:border-t data-[side=left]:inset-y-0 data-[side=left]:left-0 data-[side=left]:h-full data-[side=left]:w-3/4 data-[side=left]:border-r data-[side=right]:inset-y-0 data-[side=right]:right-0 data-[side=right]:h-full data-[side=right]:w-3/4 data-[side=right]:border-l data-[side=top]:inset-x-0 data-[side=top]:top-0 data-[side=top]:h-auto data-[side=top]:border-b data-[side=left]:sm:max-w-sm data-[side=right]:sm:max-w-sm',
      className,
    )}
    {...restProps}
    forceMount
  >
    {#snippet child({ props, open })}
      {#if open}
        <div
          {...props}
          in:motionIn|global={{ preset: preset('sheet', { side }) }}
          out:motionOut={{ preset: preset('sheet', { side }) }}
        >
          {@render children?.()}
          {#if showCloseButton}
            <SheetPrimitive.Close data-slot="sheet-close">
              {#snippet child({ props })}
                <Button variant="ghost" class="absolute top-3 right-3" size="icon-sm" {...props}>
                  <XIcon />
                  <span class="sr-only">Close</span>
                </Button>
              {/snippet}
            </SheetPrimitive.Close>
          {/if}
        </div>
      {/if}
    {/snippet}
  </SheetPrimitive.Content>
</SheetPortal>

<script lang="ts">
  import { Dialog as DialogPrimitive } from 'bits-ui';
  import { motionIn, motionOut, preset } from '#lib/motion/runtime/transitions.js';
  import XIcon from '@lucide/svelte/icons/x';
  import { Button } from '#lib/components/ui/button/index.js';
  import { cn, type WithoutChildrenOrChild } from '#lib/utils.js';
  import * as Dialog from './index.js';
  import DialogPortal from './dialog-portal.svelte';
  import type { Snippet } from 'svelte';
  import type { ComponentProps } from 'svelte';

  let {
    ref = $bindable(null),
    class: className,
    portalProps,
    children,
    showCloseButton = true,
    ...restProps
  }: WithoutChildrenOrChild<DialogPrimitive.ContentProps> & {
    portalProps?: WithoutChildrenOrChild<ComponentProps<typeof DialogPortal>>;
    children: Snippet;
    showCloseButton?: boolean;
  } = $props();
</script>

<DialogPortal {...portalProps}>
  <!-- (The overlay takes the pointer. `pointer-events: none` on the body, bits-ui's default, had
       Chrome restyle every element of the page as it opened and closed: kqIAHkga.) -->
  <Dialog.Overlay />
  <DialogPrimitive.Content
    bind:ref
    preventBodyPointerEvents={false}
    data-slot="dialog-content"
    class={cn(
      'bg-popover text-popover-foreground ring-1 ring-outline grid max-w-[calc(100%_-_2rem)] gap-4 rounded-surface shadow-lg p-4 text-sm ring-1 sm:max-w-sm fixed top-1/2 left-1/2 z-(--z-overlay) w-full -translate-x-1/2 -translate-y-1/2 outline-none',
      className,
    )}
    {...restProps}
    forceMount
  >
    {#snippet child({ props, open })}
      {#if open}
        <div
          {...props}
          in:motionIn|global={{ preset: preset('pop') }}
          out:motionOut={{ preset: preset('pop') }}
        >
          {@render children?.()}
          {#if showCloseButton}
            <DialogPrimitive.Close data-slot="dialog-close">
              {#snippet child({ props })}
                <Button variant="ghost" class="absolute top-2 right-2" size="icon-sm" {...props}>
                  <XIcon />
                  <span class="sr-only">Close</span>
                </Button>
              {/snippet}
            </DialogPrimitive.Close>
          {/if}
        </div>
      {/if}
    {/snippet}
  </DialogPrimitive.Content>
</DialogPortal>

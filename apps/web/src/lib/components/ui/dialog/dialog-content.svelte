<script lang="ts">
  import { Dialog as DialogPrimitive } from 'bits-ui';
  import { motionIn, motionOut, preset } from '#lib/motion/runtime/transitions.js';
  import XIcon from '@lucide/svelte/icons/x';
  import { Button } from '#lib/components/ui/button/index.js';
  import { IsMobile } from '#lib/hooks/is-mobile.svelte.js';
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
    variant,
    ...restProps
  }: WithoutChildrenOrChild<DialogPrimitive.ContentProps> & {
    portalProps?: WithoutChildrenOrChild<ComponentProps<typeof DialogPortal>>;
    children: Snippet;
    showCloseButton?: boolean;
    /** `steps`: a flow of steps, all in one size, over any other dialog; on phones it fills the screen */
    variant?: 'steps';
  } = $props();

  /** Filling a phone's screen, it comes up from the bottom as a sheet does */
  const narrow = new IsMobile(640);
  const motion = $derived(
    variant === 'steps' && narrow.current ? preset('sheet', { side: 'bottom' }) : preset('pop'),
  );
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
      variant === 'steps' &&
        'z-(--z-toast) h-dialog-steps flex flex-col gap-0 overflow-hidden p-0 max-sm:inset-0 max-sm:h-dvh max-sm:max-w-none max-sm:translate-none max-sm:rounded-none max-sm:pt-safe-top max-sm:pb-safe-bottom sm:max-w-md',
      className,
    )}
    {...restProps}
    forceMount
  >
    {#snippet child({ props, open })}
      {#if open}
        <div {...props} in:motionIn|global={{ preset: motion }} out:motionOut={{ preset: motion }}>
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

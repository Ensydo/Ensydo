<script lang="ts">
  import { motionIn, motionOut, preset } from '#lib/motion/runtime/transitions.js';
  import { AlertDialog as AlertDialogPrimitive } from 'bits-ui';
  import { cn, type WithoutChild, type WithoutChildrenOrChild } from '#lib/utils.js';
  import AlertDialogOverlay from './alert-dialog-overlay.svelte';
  import AlertDialogPortal from './alert-dialog-portal.svelte';
  import type { ComponentProps } from 'svelte';

  let {
    ref = $bindable(null),
    class: className,
    size = 'default',
    portalProps,
    overlayClass,
    children,
    ...restProps
  }: WithoutChild<AlertDialogPrimitive.ContentProps> & {
    size?: 'default' | 'sm';
    /** E.g. a higher z-index for a dialog that opens over another one (ReauthDialog) */
    overlayClass?: string;
    portalProps?: WithoutChildrenOrChild<ComponentProps<typeof AlertDialogPortal>>;
  } = $props();
</script>

<AlertDialogPortal {...portalProps}>
  <!-- (The overlay takes the pointer. `pointer-events: none` on the body, bits-ui's default, had
       Chrome restyle every element of the page as it opened and closed: kqIAHkga.) -->
  <AlertDialogOverlay class={overlayClass} />
  <AlertDialogPrimitive.Content
    bind:ref
    preventBodyPointerEvents={false}
    data-slot="alert-dialog-content"
    data-size={size}
    class={cn(
      'bg-popover text-popover-foreground ring-1 ring-outline gap-4 rounded-surface shadow-lg p-4 ring-1 data-[size=default]:max-w-xs data-[size=sm]:max-w-xs data-[size=default]:sm:max-w-sm group/alert-dialog-content fixed top-1/2 left-1/2 z-(--z-overlay) grid w-full -translate-x-1/2 -translate-y-1/2 outline-none',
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
        </div>
      {/if}
    {/snippet}
  </AlertDialogPrimitive.Content>
</AlertDialogPortal>

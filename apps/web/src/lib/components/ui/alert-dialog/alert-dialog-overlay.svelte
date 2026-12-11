<script lang="ts">
  import { motionIn, motionOut, preset } from '#lib/motion/runtime/transitions.js';
  import { AlertDialog as AlertDialogPrimitive } from 'bits-ui';
  import { cn } from '#lib/utils.js';

  let {
    ref = $bindable(null),
    class: className,
    ...restProps
  }: AlertDialogPrimitive.OverlayProps = $props();
</script>

<AlertDialogPrimitive.Overlay
  bind:ref
  data-slot="alert-dialog-overlay"
  class={cn('bg-scrim fixed inset-0 z-(--z-overlay)', className)}
  {...restProps}
  forceMount
>
  {#snippet child({ props, open })}
    {#if open}
      <div
        {...props}
        in:motionIn|global={{ preset: preset('scrim') }}
        out:motionOut={{ preset: preset('scrim') }}
      ></div>
    {/if}
  {/snippet}
</AlertDialogPrimitive.Overlay>

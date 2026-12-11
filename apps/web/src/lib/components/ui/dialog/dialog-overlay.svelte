<script lang="ts">
  import { motionIn, motionOut, preset } from '#lib/motion/runtime/transitions.js';
  import { Dialog as DialogPrimitive } from 'bits-ui';
  import { cn } from '#lib/utils.js';

  let {
    ref = $bindable(null),
    class: className,
    ...restProps
  }: DialogPrimitive.OverlayProps = $props();
</script>

<DialogPrimitive.Overlay
  bind:ref
  data-slot="dialog-overlay"
  class={cn('bg-scrim fixed inset-0 isolate z-(--z-overlay)', className)}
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
</DialogPrimitive.Overlay>

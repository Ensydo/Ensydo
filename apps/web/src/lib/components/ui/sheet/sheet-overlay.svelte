<script lang="ts">
  import { motionIn, motionOut, preset } from '#lib/motion/runtime/transitions.js';
  import { Dialog as SheetPrimitive } from 'bits-ui';
  import { cn } from '#lib/utils.js';

  let {
    ref = $bindable(null),
    class: className,
    ...restProps
  }: SheetPrimitive.OverlayProps = $props();
</script>

<SheetPrimitive.Overlay
  bind:ref
  data-slot="sheet-overlay"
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
</SheetPrimitive.Overlay>

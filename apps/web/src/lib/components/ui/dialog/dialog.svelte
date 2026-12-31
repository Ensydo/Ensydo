<script lang="ts">
  import { closeOnBack } from '#lib/back.svelte.js';
  import { Dialog as DialogPrimitive } from 'bits-ui';

  let {
    open = $bindable(false),
    onBack,
    ...restProps
  }: DialogPrimitive.RootProps & {
    /** Phones' Back inside it: 'stay' when it went a step back instead, or can't close now */
    onBack?: () => 'stay' | void;
  } = $props();
  // Back closes it first (lib/back.svelte.ts).
  closeOnBack(
    () => open,
    (outside) => {
      if (!outside && onBack?.() === 'stay') return 'stay';
      open = false;
      restProps.onOpenChange?.(false);
    },
  );
</script>

<DialogPrimitive.Root bind:open {...restProps} />

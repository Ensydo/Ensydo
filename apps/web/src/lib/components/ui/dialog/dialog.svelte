<script lang="ts">
  import { closeOnBack } from '#lib/back.svelte.js';
  import { Dialog as DialogPrimitive } from 'bits-ui';

  let {
    open = $bindable(false),
    onBack,
    ...restProps
  }: DialogPrimitive.RootProps & {
    /**
     * Phones' Back inside it, or (`outside`) something opened from outside that closes every
     * dialog: 'stay' when it went a step back instead, or can't close now
     */
    onBack?: (outside: boolean) => 'stay' | void;
  } = $props();
  // Back closes it first (lib/back.svelte.ts).
  closeOnBack(
    () => open,
    (outside) => {
      if (onBack?.(outside) === 'stay') return 'stay';
      open = false;
      restProps.onOpenChange?.(false);
    },
  );
</script>

<DialogPrimitive.Root bind:open {...restProps} />

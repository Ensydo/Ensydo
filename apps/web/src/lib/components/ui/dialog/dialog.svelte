<script lang="ts">
  import { closeOnBack } from '#lib/back.svelte.js';
  import { Dialog as DialogPrimitive } from 'bits-ui';

  let { open = $bindable(false), ...restProps }: DialogPrimitive.RootProps = $props();
  // Back closes it first (lib/back.svelte.ts).
  closeOnBack(
    () => open,
    () => {
      open = false;
      restProps.onOpenChange?.(false);
    },
  );
</script>

<DialogPrimitive.Root bind:open {...restProps} />

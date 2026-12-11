<script lang="ts">
  import { closeOnBack } from '#lib/back.svelte.js';
  import { AlertDialog as AlertDialogPrimitive } from 'bits-ui';

  let { open = $bindable(false), ...restProps }: AlertDialogPrimitive.RootProps = $props();
  // Back closes it first (lib/back.svelte.ts).
  closeOnBack(
    () => open,
    () => {
      open = false;
      restProps.onOpenChange?.(false);
    },
  );
</script>

<AlertDialogPrimitive.Root bind:open {...restProps} />

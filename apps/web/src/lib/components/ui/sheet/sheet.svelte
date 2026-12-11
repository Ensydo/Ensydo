<script lang="ts">
  import { backCloses, closeOnBack } from '#lib/back.svelte.js';
  import { Dialog as SheetPrimitive } from 'bits-ui';

  let {
    open = $bindable(false),
    backEntry,
    ...restProps
  }: SheetPrimitive.RootProps & {
    /** Back closes it at this size too, not only on phones */
    backEntry?: () => boolean;
  } = $props();
  // Back closes it first (lib/back.svelte.ts).
  closeOnBack(
    () => open,
    () => {
      open = false;
      restProps.onOpenChange?.(false);
    },
    () => (backEntry ?? backCloses)(),
  );
</script>

<SheetPrimitive.Root bind:open {...restProps} />

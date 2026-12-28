<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';

  /**
   * The add row at a list's end (AddRow): `first`, its + in the rows' checkbox column (17 px, 9 px
   * in), `kind`, one more thing to add beside it (their marks light up with `group/add`), `row`, all
   * of the row for the one thing it adds
   */
  let {
    look,
    class: className,
    children,
    ...rest
  }: HTMLButtonAttributes & { look: 'first' | 'kind' | 'row'; children?: Snippet } = $props();

  const KIND = 'group/add hover:text-foreground hover:bg-fill-quiet flex h-6 items-center pt-0.5';
  const LOOKS = {
    first: `${KIND} shrink-0 ps-[9px] pe-2.5 [&>svg]:size-[17px]`,
    kind: `${KIND} gap-1.5 px-2.5`,
    row: 'text-muted-foreground hover:text-foreground flex w-full items-center gap-3 px-2 text-left text-sm',
  };
</script>

<button type="button" class={cn('focus-ring rounded-md', LOOKS[look], className)} {...rest}>
  {@render children?.()}
</button>

<script lang="ts">
  import { m } from '#lib/i18n.js';
  import Pencil from '@lucide/svelte/icons/pencil';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { cn } from '#lib/utils.js';
  import AreaIcon from './AreaIcon.svelte';
  import ListIcon from './ListIcon.svelte';

  /**
   * An icon beside a name that opens its icon and colour picker (lists, habits): a tile with a
   * small pen in the corner, so it reads as changeable (New list: the bare tile, BFysQHqP). An area's shows as areas do: white on a
   * square in its colour.
   */
  let {
    icon,
    area = false,
    phone = false,
    pen = true,
    testid,
    ...rest
  }: HTMLButtonAttributes & {
    icon: { icon: string | null; color: string | null; inbox?: boolean };
    area?: boolean;
    phone?: boolean;
    pen?: boolean;
    testid: string;
  } = $props();
</script>

<button
  {...rest}
  type="button"
  class={cn(
    'hover:bg-accent focus-ring relative flex shrink-0 items-center justify-center',
    'bg-muted rounded-surface border',
    phone ? 'size-12' : 'size-10',
  )}
  aria-label={m.icon_and_colour()}
  data-testid={testid}
>
  {#if area}
    <AreaIcon area={icon} size={phone ? 'lg' : 'md'} />
  {:else}
    <ListIcon
      list={{ inbox: false, ...icon }}
      class={phone ? 'size-6 text-xl' : 'size-5 text-lg'}
    />
  {/if}
  {#if pen}<span
      class="bg-background text-muted-foreground absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full border shadow-sm"
      aria-hidden="true"
      data-testid="{testid}-pen"
    >
      <Pencil class="size-2.5" />
    </span>{/if}
</button>

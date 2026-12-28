<script lang="ts">
  import { m } from '#lib/i18n.js';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { IconTile } from '#lib/components/ui/icon-tile/index.js';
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

<IconTile {...rest} large={phone} {pen} aria-label={m.icon_and_colour()} data-testid={testid}>
  {#if area}
    <AreaIcon area={icon} size={phone ? 'lg' : 'md'} />
  {:else}
    <ListIcon
      list={{ inbox: false, ...icon }}
      class={phone ? 'size-6 text-xl' : 'size-5 text-lg'}
    />
  {/if}
</IconTile>

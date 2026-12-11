<script lang="ts">
  import { Icon } from '@lucide/svelte';
  import { currentName, loadLucide, type LucideSet } from '#lib/icons/lucide.js';
  import { BUNDLED_ICONS, LIST_ICONS } from '#lib/list-icons.js';
  import { colorText, listIcon } from '#lib/lists.js';
  import { cn } from '#lib/utils.js';

  /**
   * A list's icon: an emoji, or a Lucide icon in the list's colour. Common icons are bundled;
   * any other loads the full icon set first.
   */
  let {
    list,
    class: className = '',
  }: { list: { icon: string | null; color: string | null; inbox: boolean }; class?: string } =
    $props();

  const ref = $derived(listIcon(list));
  /** The Lucide icon's name (in `data-list-icon`, for tests) */
  const lucide = $derived(ref.kind === 'lucide' ? ref.name : undefined);
  const Bundled = $derived(ref.kind === 'lucide' ? BUNDLED_ICONS[ref.name] : undefined);
  let set = $state.raw<LucideSet | null>(null);
  $effect(() => {
    if (ref.kind === 'lucide' && !Bundled && !set) void loadLucide().then((s) => (set = s));
  });
  const classes = $derived(cn('size-4 shrink-0', colorText(list.color), className));
</script>

{#if ref.kind === 'emoji'}
  <span
    class={cn(
      'inline-flex size-4 shrink-0 items-center justify-center text-sm leading-none',
      className,
    )}
    aria-hidden="true">{ref.emoji}</span
  >
{:else if Bundled}
  <Bundled class={classes} data-list-icon={lucide} />
{:else if set}
  {@const node = set.nodes[currentName(set, ref.name)]}
  {#if node}
    <Icon iconNode={node} class={classes} data-list-icon={lucide} />
  {:else}
    {@const Fallback = LIST_ICONS.list!}
    <Fallback class={classes} data-list-icon />
  {/if}
{:else}
  <span class={cn('inline-block size-4 shrink-0', className)}></span>
{/if}

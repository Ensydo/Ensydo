<script lang="ts">
  import { untrack } from 'svelte';
  import { tip } from '#lib/tip.js';
  import { m } from '#lib/i18n.js';
  import { Icon } from '@lucide/svelte';
  import Search from '@lucide/svelte/icons/search';
  import { Input } from '#lib/components/ui/input/index.js';
  import { UseFrecency } from '#lib/hooks/use-frecency.svelte.js';
  import {
    GROUP_IDS,
    GROUP_LABELS,
    groupOf,
    ICON_GROUPS,
    recentIcons,
    type IconGroup,
  } from '#lib/icons/groups.js';
  import { currentName, loadLucide, searchIcons, type LucideSet } from '#lib/icons/lucide.js';
  import { cn } from '#lib/utils.js';
  import ChipRow from './ChipRow.svelte';

  /**
   * Any Lucide icon: search all of them by name, tag or a word in the app's language, or browse
   * the recent ones and the everyday groups, on a row of chips under the search (BFysQHqP). It
   * opens on the group of the icon it has; one in no group is among the recent ones.
   */
  let {
    value,
    colorClass = '',
    phone = false,
    onselect,
  }: {
    /** The selected icon's Lucide name */
    value: string | null;
    colorClass?: string;
    /** Bigger search field and icons, for fingers */
    phone?: boolean;
    onselect: (name: string) => void;
  } = $props();

  let set = $state.raw<LucideSet | null>(null);
  $effect(() => {
    void loadLucide().then((s) => (set = s));
  });

  const recents = new UseFrecency('ensydo:recent-icons', {}, { maxItems: 16 });
  const RECENT = 'recent' as const;
  let query = $state('');
  /** The chip tapped; until then, the one with the icon the picker opened with */
  let tapped = $state<IconGroup | typeof RECENT | null>(null);
  const openedWith = untrack(() => value);
  const known = (name: string | null) => {
    const now = set && name ? currentName(set, name) : null;
    return now && set?.nodes[now] ? now : null;
  };
  const opened = $derived(known(openedWith));
  const selected = $derived(known(value));
  const recent = $derived(
    recentIcons(
      recents.items.map(known).filter((n) => n !== null),
      opened,
      selected,
    ),
  );
  const chip = $derived(tapped ?? (opened ? (groupOf(opened) ?? RECENT) : GROUP_IDS[0]!));
  const chips = $derived([
    ...(recent.length ? [{ id: RECENT, label: m.icons_recent() }] : []),
    ...GROUP_IDS.map((id) => ({ id, label: GROUP_LABELS[id]() })),
  ]);
  const shown = $derived.by(() => {
    if (!set) return [];
    if (query.trim()) return searchIcons(set, query);
    return chip === RECENT ? recent : ICON_GROUPS[chip];
  });

  function pick(name: string) {
    recents.use(name);
    onselect(name);
  }
</script>

<!-- Same height as EmojiPicker, so switching tabs doesn't resize the dialog. -->
<div class="flex h-80 min-h-40 min-w-0 flex-col gap-2">
  <div class="relative">
    <Search
      class="text-muted-foreground pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2"
      aria-hidden="true"
    />
    <Input
      type="search"
      class={cn('h-control-lg ps-8', phone && 'text-base')}
      placeholder={set
        ? m.icons_search_n({ count: Object.keys(set.nodes).length })
        : m.icons_search()}
      aria-label={m.icons_search()}
      bind:value={query}
      data-testid="icon-search"
    />
  </div>
  <ChipRow
    items={chips}
    value={query.trim() || !set ? null : chip}
    {phone}
    label={m.icon_category()}
    testid="icon-categories"
    onpick={(id) => {
      tapped = id as typeof chip;
      query = '';
    }}
  />
  <div
    class={cn(
      'grid min-h-0 flex-1 auto-rows-min justify-between gap-0.5 overflow-y-scroll pr-1 [scrollbar-width:thin]',
      phone ? 'grid-cols-[repeat(auto-fill,2.75rem)]' : 'grid-cols-[repeat(auto-fill,2.5rem)]',
    )}
    role="radiogroup"
    aria-label={m.icon()}
  >
    {#if !set}
      <p class="text-muted-foreground col-span-full py-8 text-center text-sm">
        {m.icons_loading()}
      </p>
    {:else}
      {#each shown as name (name)}
        <button
          type="button"
          role="radio"
          aria-checked={selected === name}
          aria-label={name}
          {...tip(name)}
          class={cn(
            'focus-ring flex items-center justify-center rounded-md',
            phone ? 'size-11' : 'size-10',
            selected === name ? 'bg-accent ring-foreground/20 ring-1' : 'hover:bg-accent',
          )}
          onclick={() => pick(name)}
        >
          <Icon
            iconNode={set.nodes[name] ?? []}
            class={cn(phone ? 'size-6' : 'size-5', colorClass)}
          />
        </button>
      {:else}
        <p class="text-muted-foreground col-span-full py-8 text-center text-sm">{m.icons_none()}</p>
      {/each}
    {/if}
  </div>
</div>

<script lang="ts">
  import { tip } from '#lib/tip.js';
  import { m } from '#lib/i18n.js';
  import { Icon } from '@lucide/svelte';
  import Search from '@lucide/svelte/icons/search';
  import { Input } from '#lib/components/ui/input/index.js';
  import { UseFrecency } from '#lib/hooks/use-frecency.svelte.js';
  import { POPULAR_ICONS } from '#lib/icons/popular.js';
  import { categoryLabel, sortCategories } from '#lib/icons/categories.js';
  import { currentName, loadLucide, searchIcons, type LucideSet } from '#lib/icons/lucide.js';
  import { cn } from '#lib/utils.js';
  import ChipRow from './ChipRow.svelte';

  /**
   * Any Lucide icon: search by name, tag or a word in the app's language, or browse the recent
   * ones, the popular ones or a category, on a row of chips under the search (BFysQHqP).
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
  const RECENT = 'recent';
  const POPULAR = 'popular';
  let query = $state('');
  let category = $state(POPULAR);
  const recent = $derived(
    set
      ? [...new Set(recents.items.map((n) => currentName(set!, n)))].filter((n) => set!.nodes[n])
      : [],
  );
  const label = (c: string) =>
    c === RECENT ? m.icons_recent() : c === POPULAR ? m.icons_popular() : categoryLabel(c);
  const categories = $derived([
    ...(recent.length ? [RECENT] : []),
    POPULAR,
    ...(set ? sortCategories(Object.keys(set.categories)) : []),
  ]);
  const shown = $derived.by(() => {
    if (!set) return [];
    if (query.trim()) return searchIcons(set, query);
    if (category === RECENT) return recent;
    if (category === POPULAR) return POPULAR_ICONS;
    return set.categories[category] ?? [];
  });
  const selected = $derived(set && value ? currentName(set, value) : value);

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
    items={categories.map((c) => ({ id: c, label: label(c) }))}
    value={query.trim() ? null : category}
    {phone}
    label={m.icon_category()}
    testid="icon-categories"
    onpick={(c) => {
      category = c;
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

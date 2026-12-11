<script lang="ts">
  import { tip } from '#lib/tip.js';
  import { m } from '#lib/i18n.js';
  import Search from '@lucide/svelte/icons/search';
  import data, { type EmojiMartData } from '@emoji-mart/data';
  import { PersistedState } from 'runed';
  import { Button } from '#lib/components/ui/button/index.js';
  import { Input } from '#lib/components/ui/input/index.js';
  import * as Popover from '#lib/components/ui/popover/index.js';
  import { EMOJI_CATEGORIES, matchesEmoji, nativeOf, type SkinTone } from '#lib/emoji.js';
  import { UseFrecency } from '#lib/hooks/use-frecency.svelte.js';
  import { cn } from '#lib/utils.js';
  import ChipRow from './ChipRow.svelte';

  /**
   * Every emoji (emoji-mart's data, bundled): search, recents, skin tones and the categories as
   * chips, laid out like IconPicker (BFysQHqP). Plain buttons, so all ~1900 render quickly
   * (shadcn-svelte-extras' picker took a second).
   */
  let {
    value,
    phone = false,
    onselect,
  }: {
    value: string | null;
    /** Bigger search field, for fingers */
    phone?: boolean;
    onselect: (emoji: string) => void;
  } = $props();

  const emojis = (data as EmojiMartData).emojis;
  const categories = (data as EmojiMartData).categories.filter((c) => c.id in EMOJI_CATEGORIES);
  const skin = new PersistedState<SkinTone>('ensydo:emoji-skin', 0);
  const recents = new UseFrecency('ensydo:recent-emojis', {}, { maxItems: 16 });
  let query = $state('');
  let skinOpen = $state(false);
  /** The category shown at the top of the list. */
  let category = $state<string>('people');
  const categoryLabel = (id: string) =>
    id === 'recent' ? m.recently_used() : (EMOJI_CATEGORIES[id] ?? id);
  function followScroll() {
    if (!scroller) return;
    let current = category;
    for (const el of scroller.querySelectorAll<HTMLElement>('[data-category]'))
      if (el.offsetTop <= scroller.scrollTop + 4) current = el.dataset.category!;
    category = current;
  }
  let scroller = $state<HTMLElement | null>(null);

  const recent = $derived(recents.items.filter((id) => emojis[id]).slice(0, 16));
  const chips = $derived(
    [...(recent.length ? ['recent'] : []), ...categories.map((c) => c.id)].map((id) => ({
      id,
      label: categoryLabel(id),
    })),
  );
  const found = $derived(
    query.trim() ? Object.values(emojis).filter((e) => matchesEmoji(e, query)) : [],
  );

  function pick(id: string) {
    recents.use(id);
    onselect(nativeOf(emojis[id]!, skin.current));
  }

  function jump(id: string) {
    const target = scroller?.querySelector<HTMLElement>(`[data-category="${id}"]`);
    // The scroller is `relative`, so offsetTop is relative to it.
    if (scroller && target) scroller.scrollTop = target.offsetTop;
  }
</script>

{#snippet cell(id: string)}
  {@const e = emojis[id]}
  {#if e}
    {@const native = nativeOf(e, skin.current)}
    <button
      type="button"
      role="radio"
      aria-checked={value === native}
      aria-label={e.name}
      {...tip(e.name)}
      class={cn(
        'focus-ring flex size-10 items-center justify-center rounded-md text-2xl leading-none',
        value === native ? 'bg-accent ring-foreground/20 ring-1' : 'hover:bg-accent',
      )}
      onclick={() => pick(id)}
    >
      {native}
    </button>
  {/if}
{/snippet}

{#snippet group(id: string, label: string, ids: string[])}
  <section data-category={id}>
    <h4 class="text-muted-foreground bg-popover sticky top-0 z-10 py-1 text-xs font-medium">
      {label}
    </h4>
    <div class="grid grid-cols-[repeat(auto-fill,2.5rem)] justify-between gap-0.5">
      {#each ids as e (e)}{@render cell(e)}{/each}
    </div>
  </section>
{/snippet}

<!-- Same height as IconPicker, so switching tabs doesn't resize the dialog. -->
<div class="flex h-80 min-h-40 min-w-0 flex-col gap-2">
  <div class="flex gap-2">
    <div class="relative min-w-0 flex-1">
      <Search
        class="text-muted-foreground pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2"
        aria-hidden="true"
      />
      <Input
        type="search"
        class={cn('h-control-lg ps-8', phone && 'text-base')}
        placeholder={m.emoji_search()}
        aria-label={m.emoji_search()}
        bind:value={query}
        data-testid="emoji-search"
      />
    </div>
    <Popover.Root bind:open={skinOpen}>
      <Popover.Trigger>
        {#snippet child({ props })}
          <Button
            {...props}
            variant="outline"
            size="icon-lg"
            aria-label={m.skin_tone()}
            class="shrink-0 text-lg"
          >
            {nativeOf(emojis['wave']!, skin.current)}
          </Button>
        {/snippet}
      </Popover.Trigger>
      <Popover.Content class="w-auto flex-row gap-1 p-1" align="end">
        {#each [0, 1, 2, 3, 4, 5] as const as tone (tone)}
          <Button
            variant={skin.current === tone ? 'secondary' : 'ghost'}
            size="icon"
            class="text-lg"
            aria-label={m.skin_tone_n({ n: tone + 1 })}
            onclick={() => {
              skin.current = tone;
              skinOpen = false;
            }}
          >
            {nativeOf(emojis['wave']!, tone)}
          </Button>
        {/each}
      </Popover.Content>
    </Popover.Root>
  </div>
  <!-- Picking one scrolls there; scrolling the list turns on the one it shows -->
  <ChipRow
    items={chips}
    value={query.trim() ? null : category}
    {phone}
    label={m.icon_category()}
    testid="emoji-categories"
    onpick={(id) => {
      category = id;
      query = '';
      queueMicrotask(() => jump(id));
    }}
  />
  <div
    bind:this={scroller}
    onscroll={followScroll}
    class="relative min-h-0 flex-1 overflow-y-scroll pr-1 [scrollbar-width:thin]"
    role="radiogroup"
    aria-label={m.emoji()}
  >
    {#if query.trim()}
      <div class="grid grid-cols-[repeat(auto-fill,2.5rem)] justify-between gap-0.5">
        {#each found as e (e.id)}{@render cell(e.id)}{/each}
      </div>
      {#if !found.length}
        <p class="text-muted-foreground py-8 text-center text-sm">{m.emoji_none()}</p>
      {/if}
    {:else}
      {#if recent.length}{@render group('recent', m.recently_used(), recent)}{/if}
      {#each categories as c (c.id)}
        {@render group(c.id, EMOJI_CATEGORIES[c.id]!, c.emojis)}
      {/each}
    {/if}
  </div>
</div>

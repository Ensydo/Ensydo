<script lang="ts">
  import { untrack } from 'svelte';
  import { InlineField } from '#lib/components/ui/inline-field/index.js';
  import { m } from '#lib/i18n.js';
  import TagIcon from '@lucide/svelte/icons/tag';
  import Plus from '@lucide/svelte/icons/plus';
  import { MAX_TAG_LENGTH, MAX_TAGS } from '@ensydo/kernel';
  import { tagKey, withTag } from '#lib/tasks.js';
  import { appliedTags, tagPicks } from '#lib/tag-picks.js';
  import SheetMenu from './SheetMenu.svelte';
  import SheetMenuItem from './SheetMenuItem.svelte';
  import TagDot from './TagDot.svelte';
  import SheetDone from './SheetDone.svelte';

  /**
   * A task's tags on phones, in a sheet: a field for a new one, then every tag in its colour,
   * the ones on ticked; a tap switches one on or off and the sheet stays open (NN9A03kT). With
   * `many` (the selection bar) it says how many of the tasks have each.
   */
  let {
    open = $bindable(false),
    tags = [],
    suggestions,
    onchange,
    many,
    onpick,
    testid = 'tag-sheet',
  }: {
    open: boolean;
    tags?: string[];
    /** Tags in use elsewhere */
    suggestions: string[];
    onchange?: (tags: string[]) => void;
    /** For several tasks at once: each one's tags (then `onpick` instead of `onchange`) */
    many?: string[][];
    onpick?: (tag: string, add: boolean) => void;
    testid?: string;
  } = $props();

  let query = $state('');
  const sets = $derived(many ?? [tags]);
  /** The tags on when the sheet opened: they stay on top while switched on and off */
  let first = $state<string[]>([]);
  $effect(() => {
    if (open) first = untrack(() => appliedTags(sets));
    else query = '';
  });
  /** "#work" and "work" are the same; spaces aren't allowed in a tag. */
  const typed = $derived(
    query.trim().replace(/^#+/, '').replace(/\s+/g, '-').slice(0, MAX_TAG_LENGTH),
  );
  const picks = $derived(tagPicks(sets, suggestions, first));
  const shown = $derived(
    typed ? picks.filter((p) => tagKey(p.tag).includes(tagKey(typed))) : picks,
  );
  const isNew = $derived(!!typed && !picks.some((p) => tagKey(p.tag) === tagKey(typed)));
  /** A task can't take another tag (the selection bar adds to those that can) */
  const full = $derived(!many && tags.length >= MAX_TAGS);

  /** On for all of them unless all have it, then off for all. */
  function pick(tag: string) {
    const add = (picks.find((p) => tagKey(p.tag) === tagKey(tag))?.count ?? 0) < sets.length;
    if (add && full) return;
    if (many) onpick?.(tag, add);
    else onchange?.(add ? withTag(tags, tag) : tags.filter((t) => tagKey(t) !== tagKey(tag)));
    query = '';
  }
</script>

<SheetMenu bind:open title={m.tags()} {testid} sheet>
  {#snippet action()}<SheetDone onclick={() => (open = false)} />{/snippet}
  <form
    class="px-1 pb-1"
    onsubmit={(e) => {
      e.preventDefault();
      const top = shown.find((p) => p.count < sets.length);
      if (typed) pick(isNew ? typed : (top?.tag ?? typed));
    }}
  >
    <div class="bg-muted flex h-11 items-center gap-2 rounded-control px-3">
      <TagIcon class="text-muted-foreground size-4 shrink-0" />
      <InlineField
        size="lg"
        placeholder={m.add_tag()}
        aria-label={m.add_tag()}
        enterkeyhint="done"
        autocapitalize="off"
        autocomplete="off"
        disabled={full}
        bind:value={query}
      />
    </div>
  </form>
  {#if isNew && !full}
    <SheetMenuItem onclick={() => pick(typed)}>
      {#snippet icon()}<Plus />{/snippet}
      {typed}
    </SheetMenuItem>
  {/if}
  {#each shown as { tag, count } (tagKey(tag))}
    <SheetMenuItem
      onclick={() => pick(tag)}
      checked={count === sets.length}
      disabled={full && count === 0}
      testid="tag-option"
      trail={count > 0 && count < sets.length ? `${count}/${sets.length}` : undefined}
    >
      {#snippet icon()}<TagDot {tag} row />{/snippet}
      {tag}
    </SheetMenuItem>
  {/each}
</SheetMenu>
